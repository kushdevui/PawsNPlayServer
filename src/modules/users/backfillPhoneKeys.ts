import { logger } from '../../utils/logger.js';
import { phoneKey } from './phone.js';
import { UserModel } from './users.model.js';

/**
 * Fills `phoneKey` for users saved before OTP login existed (it only adds the field; nothing else changes).
 * Runs at start-up and is safe to run again: users that already have it are skipped.
 */
export async function backfillPhoneKeys(): Promise<number> {
  const users = await UserModel.find(
    { phone: { $nin: [null, ''] }, $or: [{ phoneKey: { $exists: false } }, { phoneKey: null }] },
    { phone: 1 },
  ).lean();
  let updated = 0;
  for (const u of users) {
    const key = phoneKey(u.phone);
    if (!key) continue;
    // Direct collection write: only phoneKey is set, phoneVerifiedAt is left as it is.
    await UserModel.collection.updateOne({ _id: u._id }, { $set: { phoneKey: key } });
    updated += 1;
  }
  if (updated) logger.info(`Filled phoneKey for ${updated} existing user(s) (OTP login).`);
  return updated;
}
