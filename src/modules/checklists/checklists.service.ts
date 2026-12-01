import { createHmac } from 'node:crypto';
import { Types, type FilterQuery } from 'mongoose';
import { env } from '../../config/env.js';
import type { AuthUser } from '../../middleware/auth.js';
import { AppError } from '../../utils/AppError.js';
import { now } from '../../utils/clock.js';
import { isObjectId } from '../../utils/objectId.js';
import type { Pagination } from '../../utils/pagination.js';
import { escapeRegex } from '../../utils/regex.js';
import { UserModel } from '../users/users.model.js';
import { ChecklistModel, type ChecklistDoc } from './checklists.model.js';
import type { ListChecklistsQuery, SubmitChecklistBody, UpdateChecklistBody } from './checklists.schema.js';
import {
  serializeChecklist,
  serializeChecklistListItem,
  type ChecklistListItem,
  type PublicChecklist,
} from './checklists.serializer.js';

/** HMAC (keyed with a server secret) so a stored hash can't be reversed by trying every IPv4 address. */
const hashIp = (ip: string | undefined): string | null =>
  ip ? createHmac('sha256', env.JWT_ACCESS_SECRET).update(`checklist-ip:${ip}`).digest('hex') : null;

/** POST /checklists (public). A filled honeypot gets a normal-looking 201 and nothing is stored. */
export async function submitChecklist(
  body: SubmitChecklistBody,
  meta: { ip: string | undefined; userAgent: string | undefined },
): Promise<{ id: string; createdAt: Date }> {
  if (body.website && body.website.trim() !== '') {
    return { id: new Types.ObjectId().toHexString(), createdAt: now() };
  }
  const doc = await ChecklistModel.create({
    parentName: body.parentName,
    dogName: body.dogName,
    phone: body.phone,
    items: body.items,
    status: 'new',
    reviewedBy: null,
    reviewedAt: null,
    ipHash: hashIp(meta.ip),
    userAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
  });
  return { id: doc._id.toHexString(), createdAt: doc.createdAt };
}

/** GET /checklists: newest first; status filter; search on dog name, parent name and phone. */
export async function listChecklists(
  { status, search }: ListChecklistsQuery,
  { skip, limit }: Pagination,
): Promise<{ items: ChecklistListItem[]; total: number }> {
  const filter: FilterQuery<ChecklistDoc> = {};
  if (status) filter.status = status;
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ dogName: pattern }, { parentName: pattern }, { phone: pattern }];
  }
  const [docs, total] = await Promise.all([
    ChecklistModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean<ChecklistDoc[]>(),
    ChecklistModel.countDocuments(filter),
  ]);
  return { items: docs.map(serializeChecklistListItem), total };
}

async function findChecklist(id: string) {
  const doc = isObjectId(id) ? await ChecklistModel.findById(id) : null;
  if (!doc) throw AppError.notFound('Checklist');
  return doc;
}

async function reviewerName(doc: ChecklistDoc): Promise<string | null> {
  if (!doc.reviewedBy) return null;
  const user = await UserModel.findById(doc.reviewedBy).select('name').lean();
  return user?.name ?? null;
}

/** GET /checklists/:id: the complete submission (every line, ticked or not, plus review info) in one response. */
export async function getChecklist(id: string): Promise<PublicChecklist> {
  const doc = await findChecklist(id);
  return serializeChecklist(doc, await reviewerName(doc));
}

/** PATCH /checklists/:id (admin). `reviewed` records who and when; back to `new` clears it. */
export async function updateChecklist(caller: AuthUser, id: string, { status }: UpdateChecklistBody): Promise<PublicChecklist> {
  const doc = await findChecklist(id);
  if (status !== doc.status) {
    doc.status = status;
    if (status === 'new') {
      doc.reviewedBy = null;
      doc.reviewedAt = null;
    } else {
      doc.reviewedBy = new Types.ObjectId(caller.id);
      doc.reviewedAt = now();
    }
    await doc.save();
  }
  return serializeChecklist(doc, await reviewerName(doc));
}
