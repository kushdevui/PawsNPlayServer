import { Types, type FilterQuery } from 'mongoose';
import type { AuthUser } from '../../middleware/auth.js';
import { AppError } from '../../utils/AppError.js';
import { now } from '../../utils/clock.js';
import { isObjectId } from '../../utils/objectId.js';
import { localDateKey } from '../../utils/time.js';
import { loadSettings } from '../settings/settings.service.js';
import { NoticeModel, type NoticeDoc } from './notices.model.js';
import type { CreateNoticeBody, UpdateNoticeBody } from './notices.schema.js';

export interface PublicNotice {
  id: string;
  title: string;
  message: string;
  pinned: boolean;
  showUntil: string | null;
  /** Still shown to dog parents (showUntil today or later, or none). */
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const todayKey = async () => localDateKey(now(), (await loadSettings()).timezone);
const isActive = (n: Pick<NoticeDoc, 'showUntil'>, today: string) => !n.showUntil || n.showUntil >= today;

const serialize = (n: NoticeDoc, today: string): PublicNotice => ({
  id: n._id.toHexString(),
  title: n.title,
  message: n.message,
  pinned: n.pinned,
  showUntil: n.showUntil ?? null,
  active: isActive(n, today),
  createdAt: n.createdAt,
  updatedAt: n.updatedAt,
});

/**
 * GET /notices: pinned first, then newest. Dog parents (role user) get only notices still shown; admin and
 * staff get every notice from the last 90 days plus anything still shown, with `active`.
 */
export async function listNotices(caller: AuthUser): Promise<PublicNotice[]> {
  const today = await todayKey();
  const stillShown: FilterQuery<NoticeDoc> = { $or: [{ showUntil: null }, { showUntil: { $gte: today } }] };
  const filter: FilterQuery<NoticeDoc> =
    caller.role === 'user' ? stillShown : { $or: [stillShown, { createdAt: { $gte: new Date(now().getTime() - 90 * 86_400_000) } }] };
  const docs = await NoticeModel.find(filter).sort({ pinned: -1, createdAt: -1, _id: -1 }).limit(100).lean<NoticeDoc[]>();
  return docs.map((n) => serialize(n, today));
}

export async function createNotice(caller: AuthUser, body: CreateNoticeBody): Promise<PublicNotice> {
  const doc = await NoticeModel.create({ ...body, createdBy: new Types.ObjectId(caller.id) });
  return serialize(doc, await todayKey());
}

async function findNotice(id: string) {
  const doc = isObjectId(id) ? await NoticeModel.findById(id) : null;
  if (!doc) throw AppError.notFound('Notice');
  return doc;
}

export async function updateNotice(id: string, changes: UpdateNoticeBody): Promise<PublicNotice> {
  const doc = await findNotice(id);
  const update = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
  if (Object.keys(update).length > 0) {
    doc.set(update);
    await doc.save();
  }
  return serialize(doc, await todayKey());
}

export async function deleteNotice(id: string): Promise<{ id: string }> {
  const doc = await findNotice(id);
  await doc.deleteOne();
  return { id };
}
