import { Router, type Request, type RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { requireAuth } from '../../middleware/auth.js';
import { methodNotAllowed } from '../../middleware/methodNotAllowed.js';
import { createRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './auth.controller.js';
import { loginBody, logoutBody, refreshBody, registerBody, updateMeBody } from './auth.schema.js';
import { otpRequestBody, otpSignupBody, otpVerifyBody, type OtpRequestBody, type OtpSignupBody, type OtpVerifyBody } from './otp/otp.schema.js';
import * as otp from './otp/otp.service.js';
import { created, ok } from '../../utils/respond.js';

const isTest = env.NODE_ENV === 'test';
const emailOf = (req: Request) => {
  const email: unknown = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
};
// Spec §7.2: login 10 attempts / 15 min / IP+email. Register: per IP. Refresh is looser (the app calls it often).
const loginLimiter = createRateLimiter({
  limit: isTest ? 10_000 : 10,
  keyGenerator: (req) => `${req.ip ?? 'unknown'}|${emailOf(req)}`,
});
const registerLimiter = createRateLimiter({ limit: isTest ? 10_000 : 20 });
const refreshLimiter = createRateLimiter({ limit: isTest ? 10_000 : 60 });
// Phone + OTP: per IP per 15 minutes (the dev provider also waits 30 s between codes for one number).
const otpLimiter = createRateLimiter({ limit: isTest ? 10_000 : env.OTP_RATE_PER_15_MIN });

const otpConfig: RequestHandler = (_req, res) => ok(res, otp.otpConfig());
const otpRequest: RequestHandler = async (req, res) => ok(res, await otp.requestDevCode(req.body as OtpRequestBody));
const otpVerify: RequestHandler = async (req, res) => ok(res, await otp.verifyOtp(req.body as OtpVerifyBody, req.get('user-agent')));
const otpSignup: RequestHandler = async (req, res) => created(res, await otp.signupWithOtp(req.body as OtpSignupBody, req.get('user-agent')));

export const authRouter = Router();

authRouter.route('/login').post(loginLimiter, validate({ body: loginBody }), controller.login).all(methodNotAllowed);
authRouter
  .route('/register')
  .post(registerLimiter, validate({ body: registerBody }), controller.register)
  .all(methodNotAllowed);
authRouter
  .route('/refresh')
  .post(refreshLimiter, validate({ body: refreshBody }), controller.refresh)
  .all(methodNotAllowed);
// Phone + OTP login (public). Email + password login above keeps working.
authRouter.route('/otp/config').get(otpConfig).all(methodNotAllowed);
authRouter.route('/otp/request').post(otpLimiter, validate({ body: otpRequestBody }), otpRequest).all(methodNotAllowed);
authRouter.route('/otp/verify').post(otpLimiter, validate({ body: otpVerifyBody }), otpVerify).all(methodNotAllowed);
authRouter.route('/otp/signup').post(otpLimiter, validate({ body: otpSignupBody }), otpSignup).all(methodNotAllowed);
// roles: any authenticated
authRouter.route('/logout').post(requireAuth, validate({ body: logoutBody }), controller.logout).all(methodNotAllowed);

export const meRouter = Router();

// roles: any authenticated
meRouter
  .route('/')
  .get(requireAuth, controller.getMe)
  .patch(requireAuth, validate({ body: updateMeBody }), controller.updateMe)
  .all(methodNotAllowed);
