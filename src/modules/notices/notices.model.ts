import { Schema, model, type Types } from 'mongoose';
import { baseSchemaOptions } from '../../db/toJSON.js';

/**
 * A notice the team posts for dog parents (the notice board on their Home screen): holiday timings, daily
 * updates, reminders. Shown until `showUntil` (a local date, inclusive) or always when null; pinned first.
 */
export interface NoticeDoc {
  _id: Types.ObjectId;
  title: string;
  message: string;
  pinned: boolean;
  showUntil: string | null; // 'YYYY-MM-DD'
  createdBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const noticeSchema = new Schema<NoticeDoc>(
  {
    title: { type: String, required: true },
    message: { type: String, required: true },
    pinned: { type: Boolean, default: false },
    showUntil: { type: String, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { ...baseSchemaOptions, collection: 'notices' },
);

noticeSchema.index({ pinned: -1, createdAt: -1 });

export const NoticeModel = model<NoticeDoc>('Notice', noticeSchema);
