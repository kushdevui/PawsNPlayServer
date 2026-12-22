/**
 * Closed dates and special capacity per date range, and the per-night space check built on them.
 * A local day's capacity: 0 when a `closed` rule covers it, else the smallest `capacity` rule covering it,
 * else the facility capacity from settings.
 */
import { Types, type FilterQuery } from 'mongoose';
import type { AuthUser } from '../../middleware/auth.js';
import { AppError } from '../../utils/AppError.js';
import { isObjectId } from '../../utils/objectId.js';
import { addLocalDays, localDateKey, startOfLocalDay } from '../../utils/time.js';
import { BookingModel, OCCUPYING_STATUSES } from '../bookings/bookings.model.js';
import { peakOccupancy, type Stay } from '../bookings/bookings.rules.js';
import { loadSettings } from '../settings/settings.service.js';
import { DateRuleModel, type DateRuleDoc } from './calendar.model.js';
import type { CreateDateRuleBody, ListDateRulesQuery } from './calendar.schema.js';

export interface PublicDateRule {
  id: string;
  from: string;
  to: string;
  kind: DateRuleDoc['kind'];
  capacity: number | null;
  note: string;
  createdAt: Date;
}

const serialize = (r: DateRuleDoc): PublicDateRule => ({
  id: r._id.toHexString(),
  from: r.from,
  to: r.to,
  kind: r.kind,
  capacity: r.kind === 'capacity' ? r.capacity : null,
  note: r.note ?? '',
  createdAt: r.createdAt,
});

/** GET /calendar-rules: by start date. Without a window: rules that haven't ended yet. */
export async function listDateRules({ from, to }: ListDateRulesQuery, todayKey: string): Promise<PublicDateRule[]> {
  const filter: FilterQuery<DateRuleDoc> = {};
  filter.to = { $gte: from ?? todayKey };
  if (to) filter.from = { $lte: to };
  const docs = await DateRuleModel.find(filter).sort({ from: 1, _id: 1 }).lean<DateRuleDoc[]>();
  return docs.map(serialize);
}

export async function createDateRule(caller: AuthUser, body: CreateDateRuleBody): Promise<PublicDateRule> {
  const doc = await DateRuleModel.create({
    from: body.from,
    to: body.to,
    kind: body.kind,
    capacity: body.kind === 'capacity' ? body.capacity : null,
    note: body.note,
    createdBy: new Types.ObjectId(caller.id),
  });
  return serialize(doc);
}

export async function deleteDateRule(id: string): Promise<{ id: string }> {
  const res = isObjectId(id) ? await DateRuleModel.deleteOne({ _id: id }) : { deletedCount: 0 };
  if (res.deletedCount === 0) throw AppError.notFound('Date rule');
  return { id };
}

/** Capacity of each local day key in [fromKey, toKey] (inclusive), with the rules applied. */
export async function capacityByDay(fromKey: string, toKey: string): Promise<{ capacityOf: (key: string) => number; closed: (key: string) => boolean }> {
  const settings = await loadSettings();
  const rules = await DateRuleModel.find({ from: { $lte: toKey }, to: { $gte: fromKey } }).lean<DateRuleDoc[]>();
  const covering = (key: string) => rules.filter((r) => r.from <= key && key <= r.to);
  const closed = (key: string) => covering(key).some((r) => r.kind === 'closed');
  const capacityOf = (key: string) => {
    const here = covering(key);
    if (here.some((r) => r.kind === 'closed')) return 0;
    const special = here.filter((r) => r.kind === 'capacity').map((r) => r.capacity ?? settings.capacity);
    return special.length ? Math.min(...special) : settings.capacity;
  };
  return { capacityOf, closed };
}

export type NightProblem = { date: string; reason: 'closed' | 'full'; capacity: number };

/**
 * The first night of [checkIn, checkOut) that is closed or already at its capacity (confirmed and checked-in
 * stays, ignoring `ignoreId`). A same-day stay is checked against its day. null when every night has space.
 */
export async function firstNightWithoutSpace(checkIn: Date, checkOut: Date, ignoreId?: string): Promise<NightProblem | null> {
  const settings = await loadSettings();
  const tz = settings.timezone;
  const firstDay = startOfLocalDay(checkIn, tz);
  const lastDay = startOfLocalDay(checkOut, tz);
  const days: Date[] = [];
  for (let d = firstDay; d.getTime() < lastDay.getTime() && days.length < 400; d = addLocalDays(d, 1, tz)) days.push(d);
  if (days.length === 0) days.push(firstDay);

  const keys = days.map((d) => localDateKey(d, tz));
  const { capacityOf } = await capacityByDay(keys[0] as string, keys[keys.length - 1] as string);
  const docs = await BookingModel.find(
    { status: { $in: OCCUPYING_STATUSES }, checkIn: { $lt: checkOut }, checkOut: { $gt: checkIn } },
    { checkIn: 1, checkOut: 1, status: 1 },
  ).lean();
  const stays: Stay[] = docs
    .filter((b) => b._id.toHexString() !== ignoreId)
    .map((b) => ({ id: b._id.toHexString(), checkIn: b.checkIn, checkOut: b.checkOut, status: b.status }));

  for (let i = 0; i < days.length; i++) {
    const key = keys[i] as string;
    const capacity = capacityOf(key);
    if (capacity <= 0) return { date: key, reason: 'closed', capacity: 0 };
    const dayStart = days[i] as Date;
    const dayEnd = addLocalDays(dayStart, 1, tz);
    const start = new Date(Math.max(dayStart.getTime(), checkIn.getTime()));
    const end = new Date(Math.min(dayEnd.getTime(), checkOut.getTime()));
    if (end.getTime() <= start.getTime()) continue;
    if (peakOccupancy(stays, start, end, OCCUPYING_STATUSES) >= capacity) return { date: key, reason: 'full', capacity };
  }
  return null;
}
