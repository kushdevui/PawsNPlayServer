import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { DogModel } from '../src/modules/dogs/dogs.model.js';
import { SETTINGS_ID, SettingsModel } from '../src/modules/settings/settings.model.js';
import { app, as, expectError, seededWorld, tokenFor, type Clients } from './helpers.js';

let c: Clients;
let id: (mockId: string) => string;

beforeEach(async () => {
  ({ c, id } = await seededWorld());
});

/** A dog the user adds themselves. */
const newDog = (overrides: Record<string, unknown> = {}) => ({
  name: 'Kaju',
  breed: 'Indie',
  gender: 'female',
  vaccinated: true,
  vaccinationExpiry: '2027-06-01',
  temperament: 'friendly',
  feedingNotes: 'Twice a day',
  ...overrides,
});

/** Capacity set straight in the DB (PATCH /settings refuses a capacity below today's check-ins). */
const setCapacity = (capacity: number) => SettingsModel.updateOne({ _id: SETTINGS_ID }, { $set: { capacity } });

/** Far from the seeded stays so capacity is predictable. */
const MARCH = { checkInDate: '2027-03-01', checkOutDate: '2027-03-04' };

describe('/me/dogs (dog parent)', () => {
  it('links the dogs the team created with the same phone, and hides internal notes', async () => {
    await DogModel.updateOne({ _id: id('d_001') }, { $set: { notes: 'Team only' } });
    const res = await c.user.get('/me/dogs');
    expect(res.status).toBe(200);
    expect(res.body.data.map((d: { name: string }) => d.name)).toEqual(['Bruno']); // Priya's phone is on Bruno
    expect(res.body.data[0]).not.toHaveProperty('notes');
    expect((await DogModel.findById(id('d_001')).lean())?.ownerId?.toHexString()).toBe(id('u_002'));
  });

  it('adds a dog with the owner taken from the profile, then edits it', async () => {
    const res = await c.user.post('/me/dogs', newDog({ ownerName: 'Someone else', status: 'archived', notes: 'x' }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Kaju', ownerId: id('u_002'), ownerPhone: '+91 98100 00002', status: 'active' });
    const dogId = res.body.data.id as string;

    const edit = await c.user.patch(`/me/dogs/${dogId}`, { weightKg: 14, medicalNotes: 'None', status: 'archived' });
    expect(edit.status).toBe(200);
    expect(edit.body.data).toMatchObject({ weightKg: 14, medicalNotes: 'None', status: 'active' }); // status is team-only
    expect((await c.user.get(`/me/dogs/${dogId}`)).body.data.name).toBe('Kaju');
  });

  it("cannot see or edit another family's dog; admin and staff can't use these routes", async () => {
    expectError(await c.user.get(`/me/dogs/${id('d_002')}`), 404, 'NOT_FOUND', 'Dog not found');
    expectError(await c.user.patch(`/me/dogs/${id('d_002')}`, { name: 'Mine' }), 404, 'NOT_FOUND');
    expectError(await c.admin.get('/me/dogs'), 403, 'FORBIDDEN');
    expectError(await c.anonymous.get('/me/dogs'), 401, 'UNAUTHORIZED');
  });

  it('validates like the admin form', async () => {
    expectError(await c.user.post('/me/dogs', newDog({ name: '' })), 422, 'VALIDATION_ERROR', 'Dog name is required.');
  });
});

describe('/me/bookings (dog parent)', () => {
  const request_ = async (overrides: Record<string, unknown> = {}) =>
    c.user.post('/me/bookings', { dogId: id('d_001'), ...MARCH, notes: 'First stay', ...overrides });

  beforeEach(async () => {
    await c.user.get('/me/dogs'); // links Bruno to Priya
  });

  it('requests a stay: pending, source app, facility times and price, does not hold a spot', async () => {
    const res = await request_();
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      dogId: id('d_001'),
      status: 'pending',
      source: 'app',
      nights: 3,
      notes: 'First stay',
      payments: [],
      amountPaid: 0,
    });
    expect(res.body.data.totalAmount).toBe(res.body.data.nights * res.body.data.pricePerNight);
    expect(res.body.data.checkIn).toBe('2027-03-01T04:30:00.000Z'); // 10:00 IST
    expect(res.body.data.checkOut).toBe('2027-03-04T12:30:00.000Z'); // 18:00 IST

    const mine = await c.user.get('/me/bookings?scope=upcoming');
    expect(mine.body.data.map((b: { id: string }) => b.id)).toContain(res.body.data.id);
  });

  it('a 22 to 28 stay is 6 nights, from 10:00 on the 22nd to 18:00 on the 28th (also across a month end)', async () => {
    const res = await request_({ checkInDate: '2027-03-22', checkOutDate: '2027-03-28' });
    expect(res.body.data).toMatchObject({ nights: 6, checkIn: '2027-03-22T04:30:00.000Z', checkOut: '2027-03-28T12:30:00.000Z' });
    const across = await request_({ dogId: id('d_001'), checkInDate: '2027-03-29', checkOutDate: '2027-04-02' });
    expect(across.body.data).toMatchObject({ nights: 4, checkIn: '2027-03-29T04:30:00.000Z', checkOut: '2027-04-02T12:30:00.000Z' });
    expect(across.body.data.totalAmount).toBe(4 * across.body.data.pricePerNight);
  });

  it('refuses past dates, reversed dates, a dog that is not theirs and a clash', async () => {
    expectError(await request_({ checkInDate: '2026-11-01', checkOutDate: '2026-11-03' }), 422, 'VALIDATION_ERROR', 'Check-in cannot be in the past.');
    expectError(await request_({ checkInDate: '2027-03-04', checkOutDate: '2027-03-01' }), 422, 'VALIDATION_ERROR', 'Check-out must be after check-in.');
    expectError(await request_({ dogId: id('d_002') }), 422, 'VALIDATION_ERROR', 'Choose a dog.');
    await request_();
    expectError(await request_(), 422, 'DOG_ALREADY_BOOKED');
  });

  it('refuses a request when a night is full, and availability shows it', async () => {
    await setCapacity(1);
    const admin = await c.admin.post('/bookings', {
      dogId: id('d_004'),
      checkIn: '2027-03-02T04:30:00.000Z',
      checkOut: '2027-03-03T12:30:00.000Z',
    });
    expect(admin.status).toBe(201);
    expectError(await request_(), 422, 'CAPACITY_FULL', 'Sorry, we are full for part of these dates. Please choose other dates.');

    const av = await c.user.get('/availability?from=2027-03-01&to=2027-03-05');
    expect(av.status).toBe(200);
    expect(av.body.data.days.map((d: { status: string }) => d.status)).toEqual(['available', 'full', 'full', 'available']);
    expect(av.body.data).toMatchObject({ checkInTime: '10:00', checkOutTime: '18:00', currency: 'INR' });
    expect(JSON.stringify(av.body.data)).not.toMatch(/Max|occupied/); // no names, no numbers
  });

  it('cancels a pending request any time; another family cannot see it', async () => {
    const res = await request_();
    const bid = res.body.data.id as string;
    const rohan = as(await tokenFor('rohan@example.com'));
    expectError(await rohan.get(`/me/bookings/${bid}`), 404, 'NOT_FOUND', 'Booking not found');

    const cancelled = await c.user.post(`/me/bookings/${bid}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('cancelled');
    expectError(await c.user.post(`/me/bookings/${bid}/cancel`), 422, 'INVALID_STATE');
  });

  it('cancels a confirmed stay until 24 hours before check-in, not after', async () => {
    const far = await request_();
    await c.admin.patch(`/bookings/${far.body.data.id}/status`, { status: 'confirmed' });
    const ok = await c.user.post(`/me/bookings/${far.body.data.id}/cancel`);
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('cancelled');

    // SEED_NOW is 23 Nov 19:30 IST: a stay checking in tomorrow at 10:00 IST is 14.5 hours away.
    const soon = await request_({ checkInDate: '2026-11-24', checkOutDate: '2026-11-26' });
    expect(soon.status).toBe(201);
    await c.admin.patch(`/bookings/${soon.body.data.id}/status`, { status: 'confirmed' });
    expectError(
      await c.user.post(`/me/bookings/${soon.body.data.id}/cancel`),
      422,
      'CANCEL_WINDOW_PASSED',
      "Stays can't be cancelled within 24 hours of check-in. Please call us if your plans have changed.",
    );
  });

  it('admin confirms a request only when there is space', async () => {
    const res = await request_();
    const bid = res.body.data.id as string;
    await setCapacity(1);
    await c.admin.post('/bookings', { dogId: id('d_004'), checkIn: '2027-03-02T04:30:00.000Z', checkOut: '2027-03-03T12:30:00.000Z' });
    expectError(await c.admin.patch(`/bookings/${bid}/status`, { status: 'confirmed' }), 422, 'CAPACITY_FULL');
    await setCapacity(15);
    const ok = await c.admin.patch(`/bookings/${bid}/status`, { status: 'confirmed' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('confirmed');
    expect((await c.user.get(`/me/bookings/${bid}`)).body.data.status).toBe('confirmed');
  });
});

describe('dogs are linked by phone once the number is proven', () => {
  it('password sign-up does not link; the first OTP login with that number does', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Max Parent', email: 'max.parent@example.com', password: 'password123', phone: '9820011111' });
    expect(res.status).toBe(201);
    const me = as(res.body.data.accessToken as string);
    expect((await me.get('/me/dogs')).body.data).toEqual([]);

    const fixed = env.OTP_DEV_FIXED_CODE;
    env.OTP_DEV_FIXED_CODE = '123456';
    try {
      await request(app).post('/api/v1/auth/otp/request').send({ phone: '9820011111' });
      const otp = await request(app).post('/api/v1/auth/otp/verify').send({ phone: '9820011111', code: '123456' });
      expect(otp.body.data).toMatchObject({ status: 'signed_in', user: { email: 'max.parent@example.com' } });
      expect((await me.get('/me/dogs')).body.data.map((d: { name: string }) => d.name)).toEqual(['Max']);
    } finally {
      env.OTP_DEV_FIXED_CODE = fixed;
    }
  });
});
