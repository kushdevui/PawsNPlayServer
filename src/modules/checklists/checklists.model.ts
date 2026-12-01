import { Schema, model, type Types } from 'mongoose';
import { baseSchemaOptions } from '../../db/toJSON.js';

export const CHECKLIST_STATUSES = ['new', 'reviewed'] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];

/** One line of the drop-off checklist, stored as shown to the dog parent (text kept so old records stay readable). */
export interface ChecklistItemDoc {
  id: string;
  section: string;
  text: string;
  checked: boolean;
}

/**
 * A public "Drop-off Checklist" submission (app route /checklist, step 3 before a stay). No raw IP is stored -
 * only an HMAC-SHA256 of it.
 */
export interface ChecklistDoc {
  _id: Types.ObjectId;
  parentName: string;
  dogName: string;
  phone: string;
  items: ChecklistItemDoc[];
  status: ChecklistStatus;
  reviewedBy: Types.ObjectId | null;
  reviewedAt: Date | null;
  ipHash: string | null;
  userAgent: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const itemSchema = new Schema<ChecklistItemDoc>(
  {
    id: { type: String, required: true },
    section: { type: String, required: true },
    text: { type: String, required: true },
    checked: { type: Boolean, required: true },
  },
  { _id: false, versionKey: false },
);

const checklistSchema = new Schema<ChecklistDoc>(
  {
    parentName: { type: String, required: true },
    dogName: { type: String, required: true },
    phone: { type: String, required: true },
    items: { type: [itemSchema], default: [] },
    status: { type: String, enum: CHECKLIST_STATUSES, default: 'new' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    ipHash: { type: String, default: null },
    userAgent: { type: String, default: null, maxlength: 300 },
  },
  { ...baseSchemaOptions, collection: 'checklists', minimize: false },
);

checklistSchema.index({ createdAt: -1 });
checklistSchema.index({ status: 1, createdAt: -1 });
checklistSchema.index({ phone: 1 });

export const ChecklistModel = model<ChecklistDoc>('Checklist', checklistSchema);
