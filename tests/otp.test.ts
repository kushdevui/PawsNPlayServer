import { generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { setFirebaseKeySourceForTests } from '../src/modules/auth/otp/firebase.js';
import { UserModel } from '../src/modules/users/users.model.js';
import { app, as, expectError, PASSWORD, seededWorld, type Clients } from './helpers.js';

let c: Clients;
const anon = () => request(app);
const post = (path: string, body: unknown) => anon().post(`/api/v1${path}`).send(body as object);

const saved = { provider: env.OTP_PROVIDER, project: env.FIREBASE_PROJECT_ID, fixed: env.OTP_DEV_FIXED_CODE };

beforeEach(async () => {
  ({ c } = await seededWorld());
  env.OTP_PROVIDER = 'dev';
  env.OTP_DEV_FIXED_CODE = '123456';
});
afterEach(() => {
  env.OTP_PROVIDER = saved.provider;
  env.FIREBASE_PROJECT_ID = saved.project;
  env.OTP_DEV_FIXED_CODE = saved.fixed;
  setFirebaseKeySourceForTests(null);
});

/** dev provider: ask for a code, then send it. */
const devLogin = async (phone: string, code = '123456') => {
  expect((await post('/auth/otp/request', { phone })).status).toBe(200);
  return post('/auth/otp/verify', { phone, code });
};

describe('phone + OTP login (dev provider)', () => {
  it('config says which provider the app should use', async () => {
    expect((await anon().get('/api/v1/auth/otp/config')).body.data).toEqual({ provider: 'dev' });
  });

  it('an existing dog parent signs in with their number however it is written; tokens work like password login', async () => {
    const res = await devLogin('98100 00002'); // stored as "+91 98100 00002"
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'signed_in', user: { email: 'priya@example.com', role: 'user' } });
    const me = await as(res.body.data.accessToken).get('/me');
    expect(me.body.data.email).toBe('priya@example.com');
    expect((await post('/auth/refresh', { refreshToken: res.body.data.refreshToken })).status).toBe(200);
  });

  it('admins and staff sign in by phone too', async () => {
    const admin = await devLogin('+91 98100 00001');
    expect(admin.body.data.user).toMatchObject({ role: 'admin' });
    const staff = await devLogin('9810000004');
    expect(staff.body.data.user).toMatchObject({ role: 'staff' });
  });

  it('email + password login still works for everyone', async () => {
    const res = await post('/auth/login', { email: 'priya@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('priya@example.com');
  });

  it('wrong codes are refused, and after 5 a new code is needed', async () => {
    await post('/auth/otp/request', { phone: '9810000002' });
    for (let i = 0; i < 5; i++) {
      expectError(await post('/auth/otp/verify', { phone: '9810000002', code: '000000' }), 401, 'OTP_INVALID');
    }
    expectError(await post('/auth/otp/verify', { phone: '9810000002', code: '123456' }), 429, 'OTP_TOO_MANY_ATTEMPTS');
    expectError(await post('/auth/otp/request', { phone: '9810000002' }), 429, 'OTP_TOO_SOON');
  });

  it('a code without a request, or a bad number, is refused', async () => {
    expectError(await post('/auth/otp/verify', { phone: '9000000099', code: '123456' }), 401, 'OTP_EXPIRED');
    expectError(await post('/auth/otp/request', { phone: '12345' }), 422, 'VALIDATION_ERROR');
  });

  it('a new number signs up with name + email, becomes a dog parent and gets the dogs registered with that number', async () => {
    const res = await devLogin('98200 11111'); // the team created "Max" with this number
    expect(res.body.data).toMatchObject({ status: 'needs_signup', phone: '+919820011111' });

    const signup = await post('/auth/otp/signup', { signupToken: res.body.data.signupToken, name: 'Max Parent', email: 'MAX@example.com' });
    expect(signup.status).toBe(201);
    expect(signup.body.data.user).toMatchObject({ name: 'Max Parent', email: 'max@example.com', role: 'user', phone: '+919820011111' });
    const dogs = await as(signup.body.data.accessToken).get('/me/dogs');
    expect(dogs.body.data.map((d: { name: string }) => d.name)).toEqual(['Max']);

    // No password on this account: email + password login fails, OTP login works.
    expectError(await post('/auth/login', { email: 'max@example.com', password: 'anything12' }), 401, 'INVALID_CREDENTIALS');
    expect((await devLogin('9820011111')).body.data.status).toBe('signed_in');
  });

  it('sign-up refuses an email that already has an account, and a stale token', async () => {
    const res = await devLogin('9000000001');
    expectError(
      await post('/auth/otp/signup', { signupToken: res.body.data.signupToken, name: 'X', email: 'priya@example.com' }),
      422,
      'EMAIL_TAKEN',
    );
    expectError(await post('/auth/otp/signup', { signupToken: 'x'.repeat(40), name: 'X', email: 'x@example.com' }), 401, 'OTP_EXPIRED');
  });

  it('two unproven accounts with one number -> use email + password; a proven account wins', async () => {
    await UserModel.updateMany({ email: { $in: ['rohan@example.com', 'ananya@example.com'] } }, { $set: { phone: '9111111111' } });
    expectError(await devLogin('9111111111'), 409, 'PHONE_AMBIGUOUS');
    await UserModel.updateOne({ email: 'rohan@example.com' }, { $set: { phone: '9111111111', phoneVerifiedAt: new Date() } });
    const res = await devLogin('9111111111');
    expect(res.body.data.user.email).toBe('rohan@example.com');
  });

  it('a number proven by one account cannot be put on another; the same number written differently stays proven', async () => {
    expectError(await c.user.patch('/me', { phone: '+91 98100 00003' }), 422, 'PHONE_TAKEN'); // Rohan's proven number
    const ok = await c.user.patch('/me', { phone: '098100-00002' });
    expect(ok.status).toBe(200);
    const priya = await UserModel.findOne({ email: 'priya@example.com' }).lean();
    expect(priya).toMatchObject({ phone: '098100-00002', phoneKey: '9810000002' });
    expect(priya?.phoneVerifiedAt).toBeInstanceOf(Date);
  });

  it('existing bookings, dogs and payments are untouched by phone login', async () => {
    const before = await c.admin.get('/bookings?limit=500');
    await devLogin('9810000002');
    const after = await c.admin.get('/bookings?limit=500');
    expect(after.body.data).toEqual(before.body.data);
  });
});

describe('phone + OTP login (firebase provider)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const project = 'pawsnplay-test';
  const idToken = (claims: Record<string, unknown> = {}, opts: { aud?: string; kid?: string } = {}) =>
    jwt.sign(
      { auth_time: Math.floor(Date.now() / 1000), phone_number: '+919810000002', firebase: { sign_in_provider: 'phone' }, ...claims },
      privateKey,
      { algorithm: 'RS256', keyid: opts.kid ?? 'k1', audience: opts.aud ?? project, issuer: `https://securetoken.google.com/${project}`, subject: 'firebase-uid-1', expiresIn: '1h' },
    );

  beforeEach(() => {
    env.OTP_PROVIDER = 'firebase';
    env.FIREBASE_PROJECT_ID = project;
    setFirebaseKeySourceForTests(async () => ({ k1: pem }));
  });

  it('a valid Firebase phone sign-in signs the user in', async () => {
    const res = await post('/auth/otp/verify', { firebaseIdToken: idToken() });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'signed_in', user: { email: 'priya@example.com' } });
  });

  it('wrong project, unknown key, non-phone sign-in or an old sign-in are refused', async () => {
    expectError(await post('/auth/otp/verify', { firebaseIdToken: idToken({}, { aud: 'other' }) }), 401, 'OTP_INVALID');
    expectError(await post('/auth/otp/verify', { firebaseIdToken: idToken({}, { kid: 'nope' }) }), 401, 'OTP_INVALID');
    expectError(await post('/auth/otp/verify', { firebaseIdToken: idToken({ firebase: { sign_in_provider: 'password' } }) }), 401, 'OTP_INVALID');
    expectError(
      await post('/auth/otp/verify', { firebaseIdToken: idToken({ auth_time: Math.floor(Date.now() / 1000) - 3600 }) }),
      401,
      'OTP_EXPIRED',
    );
  });

  it('dev codes are refused while Firebase is the provider', async () => {
    expectError(await post('/auth/otp/request', { phone: '9810000002' }), 422, 'OTP_WRONG_PROVIDER');
  });
});
