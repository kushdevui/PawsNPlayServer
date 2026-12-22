/**
 * Phone + OTP login for every role. The number is proven either by Firebase (the app signs in with Firebase
 * phone auth and sends us the ID token) or, locally, by a code this server writes to its log (dev provider).
 * Then: one account with that number -> signed in (same tokens as email + password login); no account ->
 * a short-lived sign-up token to finish with name + email; several -> ask to use email + password.
 * Email + password login keeps working alongside.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../../config/env.js';
import { AppError } from '../../../utils/AppError.js';
import { logger } from '../../../utils/logger.js';
import { linkDogsByPhone } from '../../customer/customer.service.js';
import { phoneKey, toE164 } from '../../users/phone.js';
import { UserModel } from '../../users/users.model.js';
import { issueTokens, type AuthResult } from '../auth.service.js';
import { DevOtpModel } from './devCode.model.js';
import { phoneFromFirebaseToken } from './firebase.js';
import type { OtpRequestBody, OtpSignupBody, OtpVerifyBody } from './otp.schema.js';

const CODE_TTL_MS = 5 * 60 * 1000;
const RESEND_AFTER_MS = 30 * 1000;
const MAX_ATTEMPTS = 5;
const SIGNUP_AUDIENCE = 'pawsnplay-otp-signup';

export type OtpVerifyResult =
  | ({ status: 'signed_in' } & AuthResult)
  | { status: 'needs_signup'; signupToken: string; phone: string };

/** GET /auth/otp/config (public): which way the app should get the code. */
export const otpConfig = () => ({ provider: env.OTP_PROVIDER });

const requireProvider = (provider: 'firebase' | 'dev') => {
  if (env.OTP_PROVIDER === provider) return;
  if (env.OTP_PROVIDER === 'off') throw new AppError(503, 'OTP_UNAVAILABLE', 'Phone login is not set up yet. Please log in with email and password.');
  throw new AppError(422, 'OTP_WRONG_PROVIDER', 'Please update the app and try again.');
};

const e164OrFail = (phone: string) => {
  const value = toE164(phone);
  if (!value || !phoneKey(value)) throw AppError.validation('Enter a valid 10-digit mobile number.');
  return value;
};

const hashCode = (phone: string, code: string) => createHmac('sha256', env.JWT_ACCESS_SECRET).update(`otp:${phone}:${code}`).digest('hex');

/** POST /auth/otp/request (dev provider): make a code, keep its hash for 5 minutes, write it to the log. */
export async function requestDevCode({ phone }: OtpRequestBody): Promise<{ sent: true; resendAfterSeconds: number }> {
  requireProvider('dev');
  const e164 = e164OrFail(phone);
  const key = phoneKey(e164)!;
  const last = await DevOtpModel.findOne({ phoneKey: key }).sort({ createdAt: -1 }).lean();
  if (last && Date.now() - last.createdAt.getTime() < RESEND_AFTER_MS) {
    throw new AppError(429, 'OTP_TOO_SOON', 'Please wait a few seconds before asking for another code.');
  }
  const code = env.OTP_DEV_FIXED_CODE ?? String(randomInt(100000, 1000000));
  await DevOtpModel.deleteMany({ phoneKey: key });
  await DevOtpModel.create({ phoneKey: key, phone: e164, codeHash: hashCode(e164, code), expiresAt: new Date(Date.now() + CODE_TTL_MS) });
  logger.info({ phone: e164 }, `[dev OTP] code for ${e164} is ${code} (valid 5 minutes)`);
  return { sent: true, resendAfterSeconds: RESEND_AFTER_MS / 1000 };
}

async function checkDevCode(phone: string, code: string): Promise<string> {
  requireProvider('dev');
  const e164 = e164OrFail(phone);
  const record = await DevOtpModel.findOne({ phoneKey: phoneKey(e164)! }).sort({ createdAt: -1 });
  if (!record || record.expiresAt.getTime() <= Date.now()) {
    throw new AppError(401, 'OTP_EXPIRED', 'That code has expired. Please request a new one.');
  }
  if (record.attempts >= MAX_ATTEMPTS) {
    throw new AppError(429, 'OTP_TOO_MANY_ATTEMPTS', 'Too many wrong codes. Please request a new one.');
  }
  const expected = Buffer.from(record.codeHash, 'hex');
  const given = Buffer.from(hashCode(record.phone, code), 'hex');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    record.attempts += 1;
    await record.save();
    throw new AppError(401, 'OTP_INVALID', 'That code is not right. Please check and try again.');
  }
  await DevOtpModel.deleteMany({ phoneKey: record.phoneKey });
  return record.phone;
}

/**
 * The account for a proven number: accounts that already proved this number win; else the only account with
 * it. Several unproven accounts with the same number -> ambiguous (use email + password).
 */
async function accountForPhone(key: string) {
  const users = await UserModel.find({ phoneKey: key });
  const verified = users.filter((u) => u.phoneVerifiedAt);
  const pool = verified.length ? verified : users;
  if (pool.length > 1) {
    throw new AppError(
      409,
      'PHONE_AMBIGUOUS',
      'This number is on more than one account. Please log in with email and password, or contact us.',
    );
  }
  return pool[0] ?? null;
}

const signupToken = (phone: string) =>
  jwt.sign({ phone }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', audience: SIGNUP_AUDIENCE, expiresIn: '15m' });

const phoneFromSignupToken = (token: string): string => {
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'], audience: SIGNUP_AUDIENCE });
    if (typeof payload !== 'string' && typeof payload.phone === 'string') return payload.phone;
  } catch {
    // fall through
  }
  throw new AppError(401, 'OTP_EXPIRED', 'Please verify your number again.');
};

/** POST /auth/otp/verify */
export async function verifyOtp(body: OtpVerifyBody, userAgent?: string): Promise<OtpVerifyResult> {
  let phone: string;
  if (body.firebaseIdToken) {
    requireProvider('firebase');
    phone = await phoneFromFirebaseToken(body.firebaseIdToken);
  } else {
    phone = await checkDevCode(body.phone!, body.code!);
  }
  const key = phoneKey(phone);
  if (!key) throw AppError.validation('Enter a valid 10-digit mobile number.');

  const user = await accountForPhone(key);
  if (!user) return { status: 'needs_signup', signupToken: signupToken(phone), phone };
  if (user.status !== 'active') throw new AppError(403, 'ACCOUNT_INACTIVE', 'This account is inactive. Contact support.');

  if (!user.phoneVerifiedAt) {
    // First OTP login with this number: it is now proven (the stored number text is kept as it was).
    await UserModel.updateOne({ _id: user._id }, { $set: { phoneVerifiedAt: new Date() } });
    user.phoneVerifiedAt = new Date();
  }
  if (user.role === 'user') await linkDogsByPhone(user._id.toHexString(), user.phone);
  return { status: 'signed_in', ...(await issueTokens(user, userAgent)) };
}

/** POST /auth/otp/signup: create the dog parent's account for a number proven in the last 15 minutes. */
export async function signupWithOtp(body: OtpSignupBody, userAgent?: string): Promise<AuthResult> {
  const phone = phoneFromSignupToken(body.signupToken);
  const key = phoneKey(phone)!;
  if (await accountForPhone(key)) {
    throw new AppError(409, 'PHONE_TAKEN', 'This number already has an account. Please log in.');
  }
  if (await UserModel.exists({ email: body.email })) {
    throw new AppError(
      422,
      'EMAIL_TAKEN',
      'This email already has an account. Log in with email and password, then add this number in your profile.',
    );
  }
  let user;
  try {
    user = await UserModel.create({
      name: body.name,
      email: body.email,
      phone,
      phoneVerifiedAt: new Date(),
      passwordHash: null,
      role: 'user',
      status: 'active',
    });
  } catch (err) {
    if ((err as { code?: unknown }).code === 11000) throw new AppError(422, 'EMAIL_TAKEN', 'This email is already registered.');
    throw err;
  }
  await linkDogsByPhone(user._id.toHexString(), user.phone);
  return issueTokens(user, userAgent);
}
