import { Schema, model, type Types } from 'mongoose';

/** dev provider only: one-time codes (hashed), removed by MongoDB after they expire. */
export interface DevOtpDoc {
  _id: Types.ObjectId;
  phoneKey: string;
  phone: string; // E.164
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  createdAt: Date;
}

const devOtpSchema = new Schema<DevOtpDoc>(
  {
    phoneKey: { type: String, required: true },
    phone: { type: String, required: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'otp_codes', timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

devOtpSchema.index({ phoneKey: 1, createdAt: -1 });
devOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const DevOtpModel = model<DevOtpDoc>('DevOtp', devOtpSchema);
