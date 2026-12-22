/**
 * Checks a Firebase Authentication ID token (from phone sign-in in the app) without the Admin SDK: the token is
 * an RS256 JWT signed with Google's public keys. Rules from Firebase's "Verify ID tokens using a third-party JWT
 * library": known kid, aud = project id, iss = https://securetoken.google.com/<project id>, non-empty sub,
 * auth_time in the past. On top: the sign-in was by phone and happened in the last 10 minutes.
 */
import jwt, { type JwtPayload } from 'jsonwebtoken';
import { env } from '../../../config/env.js';
import { AppError } from '../../../utils/AppError.js';

const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const MAX_SIGN_IN_AGE_SECONDS = 10 * 60;

type KeySource = () => Promise<Record<string, string>>;

let cache: { keys: Record<string, string>; expiresAt: number } | null = null;

/** Google's current public certificates by key id, cached for as long as Google says (Cache-Control max-age). */
const googleKeys: KeySource = async () => {
  if (cache && cache.expiresAt > Date.now()) return cache.keys;
  const res = await fetch(CERTS_URL);
  if (!res.ok) throw new AppError(503, 'OTP_UNAVAILABLE', 'Phone login is not available right now. Please try again.');
  const keys = (await res.json()) as Record<string, string>;
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
  cache = { keys, expiresAt: Date.now() + maxAge * 1000 };
  return keys;
};

let keySource: KeySource = googleKeys;

/** Tests only: sign tokens with a local key instead of Google's. */
export const setFirebaseKeySourceForTests = (source: KeySource | null) => {
  keySource = source ?? googleKeys;
  cache = null;
};

const invalid = () => new AppError(401, 'OTP_INVALID', 'That code could not be verified. Please try again.');

/** The verified phone number (E.164, e.g. +919810000002) from a Firebase ID token. */
export async function phoneFromFirebaseToken(idToken: string, projectId = env.FIREBASE_PROJECT_ID): Promise<string> {
  if (!projectId) throw new AppError(503, 'OTP_UNAVAILABLE', 'Phone login is not set up yet.');
  const header = jwt.decode(idToken, { complete: true })?.header;
  if (!header || header.alg !== 'RS256' || !header.kid) throw invalid();
  const key = (await keySource())[header.kid];
  if (!key) throw invalid();

  let payload: JwtPayload;
  try {
    const verified = jwt.verify(idToken, key, {
      algorithms: ['RS256'],
      audience: projectId,
      issuer: `https://securetoken.google.com/${projectId}`,
    });
    if (typeof verified === 'string') throw invalid();
    payload = verified;
  } catch {
    throw invalid();
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : 0;
  const provider = (payload.firebase as { sign_in_provider?: unknown } | undefined)?.sign_in_provider;
  if (!payload.sub || authTime > nowSeconds + 60 || provider !== 'phone') throw invalid();
  if (nowSeconds - authTime > MAX_SIGN_IN_AGE_SECONDS) {
    throw new AppError(401, 'OTP_EXPIRED', 'That code has expired. Please request a new one.');
  }
  const phone = typeof payload.phone_number === 'string' ? payload.phone_number : '';
  if (!/^\+\d{10,15}$/.test(phone)) throw invalid();
  return phone;
}
