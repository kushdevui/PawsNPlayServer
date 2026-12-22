import { z } from 'zod';

const PHONE = 'Enter a valid 10-digit mobile number.';
const phone = z.string({ required_error: PHONE, invalid_type_error: PHONE }).trim().min(10, PHONE).max(20, PHONE);

/** POST /auth/otp/request (dev provider): send a code to this number. */
export const otpRequestBody = z.object({ phone });
export type OtpRequestBody = z.infer<typeof otpRequestBody>;

/** POST /auth/otp/verify: firebase -> { firebaseIdToken }; dev -> { phone, code }. */
export const otpVerifyBody = z
  .object({
    firebaseIdToken: z.string().min(20).max(5000).optional(),
    phone: phone.optional(),
    code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.').optional(),
  })
  .refine((b) => !!b.firebaseIdToken || (!!b.phone && !!b.code), { message: 'Enter the 6-digit code.' });
export type OtpVerifyBody = z.infer<typeof otpVerifyBody>;

/** POST /auth/otp/signup: a new number finishes sign-up with a name and email. */
export const otpSignupBody = z.object({
  signupToken: z.string({ required_error: 'Please verify your number again.' }).min(20, 'Please verify your number again.'),
  name: z.string({ required_error: 'Enter your name.', invalid_type_error: 'Enter your name.' }).trim().min(1, 'Enter your name.').max(100, 'Name is too long.'),
  email: z
    .string({ required_error: 'Enter your email.', invalid_type_error: 'Enter your email.' })
    .trim()
    .toLowerCase()
    .email('Enter a valid email address.'),
});
export type OtpSignupBody = z.infer<typeof otpSignupBody>;
