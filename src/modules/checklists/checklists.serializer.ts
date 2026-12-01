import type { Types } from 'mongoose';
import type { ChecklistDoc, ChecklistItemDoc, ChecklistStatus } from './checklists.model.js';

/** GET /checklists/:id - the complete submission in one response. ipHash and userAgent are never returned. */
export interface PublicChecklist {
  id: string;
  status: ChecklistStatus;
  parentName: string;
  dogName: string;
  phone: string;
  items: ChecklistItemDoc[];
  checkedCount: number;
  totalCount: number;
  reviewedBy: string | null;
  /** Name of the reviewer (null when not reviewed, or the user no longer exists). */
  reviewedByName: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** One row of GET /checklists. */
export interface ChecklistListItem {
  id: string;
  status: ChecklistStatus;
  createdAt: Date;
  parentName: string;
  dogName: string;
  phone: string;
  checkedCount: number;
  totalCount: number;
}

const hex = (id: Types.ObjectId | null | undefined): string | null => (id ? id.toHexString() : null);
const items = (c: ChecklistDoc): ChecklistItemDoc[] =>
  (c.items ?? []).map((i) => ({ id: i.id, section: i.section, text: i.text, checked: i.checked }));

export const serializeChecklist = (c: ChecklistDoc, reviewedByName: string | null = null): PublicChecklist => {
  const list = items(c);
  return {
    id: c._id.toHexString(),
    status: c.status,
    parentName: c.parentName,
    dogName: c.dogName,
    phone: c.phone,
    items: list,
    checkedCount: list.filter((i) => i.checked).length,
    totalCount: list.length,
    reviewedBy: hex(c.reviewedBy),
    reviewedByName: c.reviewedBy ? reviewedByName : null,
    reviewedAt: c.reviewedAt ?? null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
};

export const serializeChecklistListItem = (c: ChecklistDoc): ChecklistListItem => {
  const list = c.items ?? [];
  return {
    id: c._id.toHexString(),
    status: c.status,
    createdAt: c.createdAt,
    parentName: c.parentName,
    dogName: c.dogName,
    phone: c.phone,
    checkedCount: list.filter((i) => i.checked).length,
    totalCount: list.length,
  };
};
