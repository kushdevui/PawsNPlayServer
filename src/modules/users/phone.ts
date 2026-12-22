/**
 * Phone numbers as login identities. Numbers are stored as typed (e.g. "+91 98100 00002"); `phoneKey` is the
 * last 10 digits, so "+91 98100 00002", "098100-00002" and Firebase's "+919810000002" are the same number.
 */
export const phoneKey = (phone: string | null | undefined): string | null => {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
};

/** "+91XXXXXXXXXX" for a 10-digit Indian number, or the number with only + and digits if it has a country code. */
export const toE164 = (phone: string): string | null => {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+') && digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return null;
};
