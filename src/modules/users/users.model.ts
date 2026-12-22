import { Schema, model, type Types } from 'mongoose';
import { baseSchemaOptions } from '../../db/toJSON.js';
import { ROLES, USER_STATUSES, type Role, type UserStatus } from '../auth/roles.js';
import { phoneKey } from './phone.js';

/** Stored shape (spec §6.1). Public shape = app `User` (see users.serializer.ts). */
export interface UserDoc {
  _id: Types.ObjectId;
  name: string;
  email: string;
  /** null for accounts made with phone + OTP only (they can't use email + password until one is set). */
  passwordHash: string | null;
  role: Role;
  phone: string | null;
  /** Last 10 digits of `phone` (phone.ts); how OTP login finds the account. Kept in step by the hooks below. */
  phoneKey: string | null;
  /** When this phone number was last proven with an OTP; cleared when the number changes. */
  phoneVerifiedAt: Date | null;
  avatarUrl: string | null;
  status: UserStatus;
  /** Bumped to revoke every token of the user (logout-all, deactivation). */
  tokenVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<UserDoc>(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    email: { type: String, required: true, trim: true, lowercase: true, unique: true },
    passwordHash: { type: String, default: null },
    role: { type: String, enum: ROLES, required: true, default: 'user' },
    phone: { type: String, default: null },
    phoneKey: { type: String, default: null },
    phoneVerifiedAt: { type: Date, default: null },
    avatarUrl: { type: String, default: null },
    status: { type: String, enum: USER_STATUSES, required: true, default: 'active' },
    tokenVersion: { type: Number, default: 0 },
  },
  { ...baseSchemaOptions, collection: 'users' },
);

userSchema.index({ role: 1, status: 1 });
userSchema.index({ phoneKey: 1 });

// Keep phoneKey in step with phone, and forget the verification when the number changes.
userSchema.pre('save', function () {
  if (this.isModified('phone')) {
    const key = phoneKey(this.phone);
    if (key !== this.phoneKey) {
      this.phoneKey = key;
      if (!this.isModified('phoneVerifiedAt')) this.phoneVerifiedAt = null;
    }
  }
});

userSchema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function () {
  const update = this.getUpdate() as Record<string, unknown> | null;
  if (!update || Array.isArray(update)) return;
  const set = (update.$set ?? {}) as Record<string, unknown>;
  const phone = 'phone' in set ? set.phone : 'phone' in update ? update.phone : undefined;
  if (phone === undefined) return;
  const next: Record<string, unknown> = { ...set, phoneKey: phoneKey(phone as string | null) };
  if (!('phoneVerifiedAt' in set) && !('phoneVerifiedAt' in update)) next.phoneVerifiedAt = null;
  this.setUpdate({ ...update, $set: next });
});

export const UserModel = model<UserDoc>('User', userSchema);
