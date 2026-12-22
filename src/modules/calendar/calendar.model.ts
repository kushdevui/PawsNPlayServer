import { Schema, model, type Types } from 'mongoose';
import { baseSchemaOptions } from '../../db/toJSON.js';

export const DATE_RULE_KINDS = ['closed', 'capacity'] as const;
export type DateRuleKind = (typeof DATE_RULE_KINDS)[number];

/**
 * A rule for a range of local dates (both ends included): `closed` (no stays those nights) or `capacity`
 * (a different number of dogs those nights, e.g. fewer staff on a holiday). Used by availability, dog parents'
 * requests and confirming requests. Admin bookings are not blocked by rules (the team decides).
 */
export interface DateRuleDoc {
  _id: Types.ObjectId;
  from: string; // 'YYYY-MM-DD'
  to: string; // 'YYYY-MM-DD', inclusive
  kind: DateRuleKind;
  capacity: number | null;
  note: string;
  createdBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const dateRuleSchema = new Schema<DateRuleDoc>(
  {
    from: { type: String, required: true },
    to: { type: String, required: true },
    kind: { type: String, enum: DATE_RULE_KINDS, required: true },
    capacity: { type: Number, default: null },
    note: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { ...baseSchemaOptions, collection: 'date_rules' },
);

dateRuleSchema.index({ from: 1, to: 1 });

export const DateRuleModel = model<DateRuleDoc>('DateRule', dateRuleSchema);
