import { beforeEach, describe, expect, it } from 'vitest';
import { expectError, seededWorld, type Clients } from './helpers.js';

let c: Clients;
let id: (mockId: string) => string;

beforeEach(async () => {
  ({ c, id } = await seededWorld());
});

const statuses = (res: { body: { data: { days: Array<{ status: string }> } } }) => res.body.data.days.map((d) => d.status);

describe('/calendar-rules (closed dates, special capacity)', () => {
  it('admin adds and removes rules; staff can read; users and anonymous cannot', async () => {
    const res = await c.admin.post('/calendar-rules', { from: '2027-03-02', to: '2027-03-03', kind: 'closed', note: 'Holi' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ from: '2027-03-02', to: '2027-03-03', kind: 'closed', capacity: null, note: 'Holi' });

    const list = await c.staff.get('/calendar-rules');
    expect(list.body.data.map((r: { id: string }) => r.id)).toEqual([res.body.data.id]);
    expectError(await c.staff.post('/calendar-rules', { from: '2027-03-02', to: '2027-03-03', kind: 'closed' }), 403, 'FORBIDDEN');
    expectError(await c.user.get('/calendar-rules'), 403, 'FORBIDDEN');
    expectError(await c.anonymous.get('/calendar-rules'), 401, 'UNAUTHORIZED');

    expect((await c.admin.delete(`/calendar-rules/${res.body.data.id}`)).status).toBe(200);
    expect((await c.staff.get('/calendar-rules')).body.data).toEqual([]);
  });

  it('validates dates and capacity', async () => {
    expectError(
      await c.admin.post('/calendar-rules', { from: '2027-03-05', to: '2027-03-01', kind: 'closed' }),
      422, 'VALIDATION_ERROR', 'End date must be on or after the start date.',
    );
    expectError(
      await c.admin.post('/calendar-rules', { from: '2027-03-01', to: '2027-03-01', kind: 'capacity' }),
      422, 'VALIDATION_ERROR', 'Enter how many dogs you can take on these dates.',
    );
  });

  it('closed dates show as closed and block requests; special capacity changes what is full', async () => {
    await c.user.get('/me/dogs'); // links Bruno to Priya
    await c.admin.post('/calendar-rules', { from: '2027-03-02', to: '2027-03-02', kind: 'closed' });
    await c.admin.post('/calendar-rules', { from: '2027-03-04', to: '2027-03-04', kind: 'capacity', capacity: 1 });
    await c.admin.post('/bookings', { dogId: id('d_004'), checkIn: '2027-03-04T04:30:00.000Z', checkOut: '2027-03-05T12:30:00.000Z' });

    const av = await c.user.get('/availability?from=2027-03-01&to=2027-03-06');
    expect(statuses(av)).toEqual(['available', 'closed', 'available', 'full', 'available']);

    expectError(
      await c.user.post('/me/bookings', { dogId: id('d_001'), checkInDate: '2027-03-01', checkOutDate: '2027-03-03' }),
      422, 'DATE_CLOSED', 'Sorry, we are closed on 2 Mar 2027. Please choose other dates.',
    );
    expectError(
      await c.user.post('/me/bookings', { dogId: id('d_001'), checkInDate: '2027-03-04', checkOutDate: '2027-03-05' }),
      422, 'CAPACITY_FULL',
    );
    // Check-out day may be closed (no night there).
    const ok = await c.user.post('/me/bookings', { dogId: id('d_001'), checkInDate: '2027-03-01', checkOutDate: '2027-03-02' });
    expect(ok.status).toBe(201);
  });

  it('confirming a request respects a closed date added later', async () => {
    await c.user.get('/me/dogs');
    const req = await c.user.post('/me/bookings', { dogId: id('d_001'), checkInDate: '2027-03-10', checkOutDate: '2027-03-12' });
    await c.admin.post('/calendar-rules', { from: '2027-03-11', to: '2027-03-11', kind: 'closed' });
    expectError(await c.admin.patch(`/bookings/${req.body.data.id}/status`, { status: 'confirmed' }), 422, 'DATE_CLOSED');
  });
});

describe('/notices (notice board)', () => {
  it('admin posts; dog parents see current notices, pinned first; expired ones only for the team', async () => {
    const a = await c.admin.post('/notices', { title: 'Diwali timings', message: 'Drop-off till 6 pm on 1 Nov.' });
    expect(a.status).toBe(201);
    const b = await c.admin.post('/notices', { title: 'Pinned', message: 'Bring vaccination records.', pinned: true });
    await c.admin.post('/notices', { title: 'Old', message: 'Expired.', showUntil: '2026-11-01' });

    const forUser = await c.user.get('/notices');
    expect(forUser.status).toBe(200);
    expect(forUser.body.data.map((n: { title: string }) => n.title)).toEqual(['Pinned', 'Diwali timings']);

    const forTeam = await c.staff.get('/notices');
    expect(forTeam.body.data.map((n: { title: string; active: boolean }) => [n.title, n.active])).toEqual([
      ['Pinned', true],
      ['Old', false],
      ['Diwali timings', true],
    ]);

    const edit = await c.admin.patch(`/notices/${a.body.data.id}`, { message: 'Drop-off till 7 pm.' });
    expect(edit.body.data.message).toBe('Drop-off till 7 pm.');
    expect((await c.admin.delete(`/notices/${b.body.data.id}`)).status).toBe(200);
    expect((await c.user.get('/notices')).body.data).toHaveLength(1);
  });

  it('only admin changes notices; validation messages', async () => {
    expectError(await c.user.post('/notices', { title: 'x', message: 'y' }), 403, 'FORBIDDEN');
    expectError(await c.staff.post('/notices', { title: 'x', message: 'y' }), 403, 'FORBIDDEN');
    expectError(await c.anonymous.get('/notices'), 401, 'UNAUTHORIZED');
    expectError(await c.admin.post('/notices', { title: '', message: 'y' }), 422, 'VALIDATION_ERROR', 'Enter a title.');
  });
});
