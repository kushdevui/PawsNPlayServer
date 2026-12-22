import { DateTime } from 'luxon';

/** 'YYYY-MM-DD' -> '24 Dec 2026' for messages (falls back to the key itself). */
export const formatDateKey = (key: string): string => {
  const d = DateTime.fromISO(key);
  return d.isValid ? d.toFormat('d LLL yyyy') : key;
};
