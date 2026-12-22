/**
 * The dog parent's side of the API (role `user`): their own dogs, their own stays and booking requests,
 * and day-level availability. Everything is scoped to dogs whose ownerId is the caller.
 */
import { Types, type FilterQuery } from 'mongoose';
import type { AuthUser } from '../../middleware/auth.js';
import { AppError } from '../../utils/AppError.js';
import { now } from '../../utils/clock.js';
import { isObjectId } from '../../utils/objectId.js';
import { addLocalDays, localDateKey, localDateTime, nightsBetween, parseDateKey, startOfLocalDay } from '../../utils/time.js';
import { BookingModel, OCCUPYING_STATUSES, OPEN_STATUSES, type BookingDoc, type BookingStatus } from '../bookings/bookings.model.js';
import { money, peakOccupancy, type Stay } from '../bookings/bookings.rules.js';
import { formatDateKey } from '../../utils/format.js';
import { withDog, withDogs, type PublicBooking } from '../bookings/bookings.serializer.js';
import { capacityByDay, firstNightWithoutSpace } from '../calendar/calendar.service.js';
import { DogModel, type DogDoc, type DogDocumentDoc } from '../dogs/dogs.model.js';
import { serializeDog, type PublicDog } from '../dogs/dogs.serializer.js';
import { loadSettings, withFacilityLock } from '../settings/settings.service.js';
import { UserModel } from '../users/users.model.js';
import type { AvailabilityQuery, CreateMyDogBody, ListMyBookingsQuery, RequestBookingBody, UpdateMyDogBody } from './customer.schema.js';

export const MAX_AVAILABILITY_DAYS = 92;
export const MAX_REQUEST_NIGHTS = 60;

/** The dog parent's view of a dog: the team's internal `notes` are never sent. */
export type OwnerDog = Omit<PublicDog, 'notes'>;
const toOwnerDog = (d: DogDoc): OwnerDog => {
  const { notes: _internal, ...dog } = serializeDog(d);
  return dog;
};

/** Phone numbers match on their last 10 digits ("+91 98765 43210" = "098765-43210"). */
export const phoneKey = (phone: string | null | undefined): string => (phone ?? '').replace(/\D/g, '').slice(-10);

/**
 * Gives the user every dog the team created with their phone number and no owner yet - only once the number is
 * proven with an OTP (phoneVerifiedAt), so nobody can claim dogs by typing someone else's number. Runs at OTP
 * login / sign-up and whenever the user opens their dogs (so dogs added later by the team show up).
 */
export async function linkDogsByPhone(userId: string, phone: string | null | undefined): Promise<number> {
  const key = phoneKey(phone);
  if (key.length < 10) return 0;
  const owner = await UserModel.findById(userId, { phoneKey: 1, phoneVerifiedAt: 1 }).lean();
  if (!owner?.phoneVerifiedAt || owner.phoneKey !== key) return 0;
  const candidates = await DogModel.find({ ownerId: null }, { ownerPhone: 1 }).lean();
  const ids = candidates.filter((d) => phoneKey(d.ownerPhone) === key).map((d) => d._id);
  if (ids.length === 0) return 0;
  const res = await DogModel.updateMany({ _id: { $in: ids }, ownerId: null }, { $set: { ownerId: new Types.ObjectId(userId) } });
  return res.modifiedCount;
}

async function profileOf(caller: AuthUser) {
  const user = await UserModel.findById(caller.id, { name: 1, phone: 1 }).lean();
  if (!user) throw AppError.unauthorized();
  return user;
}

// ---------- Dogs ----------

/** GET /me/dogs: the caller's active dogs, by name (links any new phone matches first). */
export async function listMyDogs(caller: AuthUser): Promise<OwnerDog[]> {
  const user = await profileOf(caller);
  await linkDogsByPhone(caller.id, user.phone);
  const dogs = await DogModel.find({ ownerId: caller.id, status: 'active' })
    .collation({ locale: 'en', strength: 2 })
    .sort({ name: 1, _id: 1 })
    .lean<DogDoc[]>();
  return dogs.map(toOwnerDog);
}

async function findMyDog(caller: AuthUser, id: string) {
  const dog = isObjectId(id) ? await DogModel.findOne({ _id: id, ownerId: caller.id }) : null;
  if (!dog) throw AppError.notFound('Dog');
  return dog;
}

export async function getMyDog(caller: AuthUser, id: string): Promise<OwnerDog> {
  return toOwnerDog(await findMyDog(caller, id));
}

type DocumentInput = NonNullable<UpdateMyDogBody['documents']>[number];
const toStoredDocuments = (docs: DocumentInput[]): Array<Partial<DogDocumentDoc>> =>
  docs.map(({ id, uploadedAt, ...doc }) => ({ ...(id ? { _id: id } : {}), ...doc, uploadedAt: uploadedAt ?? now() }));

/** POST /me/dogs: owner name and phone come from the profile (a phone is needed so the team can reach them). */
export async function createMyDog(caller: AuthUser, { documents, ...input }: CreateMyDogBody): Promise<OwnerDog> {
  const user = await profileOf(caller);
  if (!user.phone?.trim()) throw AppError.validation('Please add your phone number in your profile first.');
  const dog = await DogModel.create({
    ...input,
    documents: toStoredDocuments(documents),
    ownerId: new Types.ObjectId(caller.id),
    ownerName: user.name,
    ownerPhone: user.phone,
    status: 'active',
    notes: '',
  });
  return toOwnerDog(dog);
}

/** PATCH /me/dogs/:id: partial update of their own dog; `documents` replaces the whole list. */
export async function updateMyDog(caller: AuthUser, id: string, { documents, ...changes }: UpdateMyDogBody): Promise<OwnerDog> {
  const dog = await findMyDog(caller, id);
  const update: Record<string, unknown> = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
  if (documents !== undefined) update.documents = toStoredDocuments(documents);
  if (Object.keys(update).length > 0) {
    dog.set(update);
    await dog.save();
  }
  return toOwnerDog(dog);
}

// ---------- Bookings ----------

const UPCOMING: BookingStatus[] = ['pending', 'confirmed', 'checked_in'];
const PAST: BookingStatus[] = ['checked_out', 'cancelled'];

const myDogIds = async (caller: AuthUser) =>
  (await DogModel.find({ ownerId: caller.id }, { _id: 1 }).lean()).map((d) => d._id);

/** GET /me/bookings: stays of the caller's dogs. Upcoming soonest first; past and all newest first. */
export async function listMyBookings(caller: AuthUser, { scope }: ListMyBookingsQuery): Promise<PublicBooking[]> {
  const filter: FilterQuery<BookingDoc> = { dogId: { $in: await myDogIds(caller) } };
  if (scope === 'upcoming') filter.status = { $in: UPCOMING };
  if (scope === 'past') filter.status = { $in: PAST };
  const docs = await BookingModel.find(filter)
    .sort(scope === 'upcoming' ? { checkIn: 1, _id: 1 } : { checkIn: -1, _id: -1 })
    .limit(200)
    .lean<BookingDoc[]>();
  return withDogs(docs);
}

async function findMyBooking(caller: AuthUser, id: string) {
  const booking = isObjectId(id) ? await BookingModel.findById(id) : null;
  if (!booking || !(await DogModel.exists({ _id: booking.dogId, ownerId: caller.id }))) throw AppError.notFound('Booking');
  return booking;
}

/** GET /me/bookings/:id: one stay with its payments and balance (view only). */
export async function getMyBooking(caller: AuthUser, id: string): Promise<PublicBooking> {
  return withDog(await findMyBooking(caller, id));
}

/**
 * POST /me/bookings: a stay request (`pending`, source `app`). Pending requests don't hold a spot: the team
 * confirms or declines them. Refused up front when the dog already has a stay or request in those dates,
 * or when any night is already full.
 */
export async function requestBooking(caller: AuthUser, body: RequestBookingBody): Promise<PublicBooking> {
  const booking = await withFacilityLock(async () => {
    const dog = await DogModel.findOne({ _id: body.dogId, ownerId: caller.id }).lean();
    if (!dog) throw AppError.validation('Choose a dog.');
    if (dog.status !== 'active') throw AppError.validation(`${dog.name} is archived. Please contact us.`);

    const settings = await loadSettings();
    const tz = settings.timezone;
    const checkIn = localDateTime(body.checkInDate, settings.defaultCheckInTime, tz);
    const checkOut = localDateTime(body.checkOutDate, settings.defaultCheckOutTime, tz);
    if (!checkIn) throw AppError.validation('Choose a check-in date.');
    if (!checkOut) throw AppError.validation('Choose a check-out date.');
    if (body.checkOutDate <= body.checkInDate) throw AppError.validation('Check-out must be after check-in.');
    if (body.checkInDate < localDateKey(now(), tz)) throw AppError.validation('Check-in cannot be in the past.');
    const nights = nightsBetween(checkIn, checkOut, tz);
    if (nights > MAX_REQUEST_NIGHTS) {
      throw AppError.validation(`For stays longer than ${MAX_REQUEST_NIGHTS} nights, please contact us.`);
    }

    const clash = await BookingModel.exists({
      dogId: dog._id,
      status: { $in: OPEN_STATUSES },
      checkIn: { $lt: checkOut },
      checkOut: { $gt: checkIn },
    });
    if (clash) {
      throw AppError.rule('DOG_ALREADY_BOOKED', `${dog.name} already has a booking or request in these dates.`);
    }

    const problem = await firstNightWithoutSpace(checkIn, checkOut);
    if (problem?.reason === 'closed') {
      throw AppError.rule('DATE_CLOSED', `Sorry, we are closed on ${formatDateKey(problem.date)}. Please choose other dates.`, { date: problem.date });
    }
    if (problem) {
      throw AppError.rule('CAPACITY_FULL', 'Sorry, we are full for part of these dates. Please choose other dates.', { date: problem.date });
    }

    const by = new Types.ObjectId(caller.id);
    return BookingModel.create({
      dogId: dog._id,
      checkIn,
      checkOut,
      status: 'pending',
      kennel: null,
      nights,
      pricePerNight: settings.pricePerNight,
      totalAmount: money(nights * settings.pricePerNight),
      currency: settings.currency,
      notes: body.notes,
      source: 'app',
      createdBy: by,
      payments: [],
      statusHistory: [{ status: 'pending', at: now(), by }],
    });
  });
  return withDog(booking);
}

/** A confirmed stay can be cancelled by the dog parent until this many hours before check-in. */
export const CANCEL_NOTICE_HOURS = 24;

/**
 * POST /me/bookings/:id/cancel. A request that is still pending can be withdrawn any time. A confirmed stay can
 * be cancelled until 24 hours before check-in; after that (and once checked in) only the team can change it.
 * Money already paid stays recorded; the team settles any refund.
 */
export async function cancelMyBooking(caller: AuthUser, id: string): Promise<PublicBooking> {
  const booking = await findMyBooking(caller, id);
  if (booking.status !== 'pending' && booking.status !== 'confirmed') {
    throw AppError.rule('INVALID_STATE', 'This stay can no longer be cancelled here. Please contact us.');
  }
  if (booking.status === 'confirmed' && booking.checkIn.getTime() - now().getTime() < CANCEL_NOTICE_HOURS * 3_600_000) {
    throw AppError.rule(
      'CANCEL_WINDOW_PASSED',
      `Stays can't be cancelled within ${CANCEL_NOTICE_HOURS} hours of check-in. Please call us if your plans have changed.`,
    );
  }
  const saved = await BookingModel.findOneAndUpdate(
    { _id: booking._id, status: booking.status },
    { $set: { status: 'cancelled' }, $push: { statusHistory: { status: 'cancelled', at: now(), by: new Types.ObjectId(caller.id) } } },
    { new: true },
  );
  if (!saved) throw AppError.rule('INVALID_STATE', 'This booking was just changed. Refresh and try again.');
  return withDog(saved);
}

// ---------- Availability ----------

export type DayAvailability = 'available' | 'few' | 'full' | 'closed' | 'past';

/** "Few left" when this many spots or fewer remain (20% of capacity, at least 1). */
export const fewLeftThreshold = (capacity: number) => Math.max(1, Math.round(capacity * 0.2));

/**
 * GET /availability (any signed-in role): each local day is available, few (spots running out), full, closed
 * (a closed-dates rule) or past. Special-capacity rules change a day's capacity.
 * No numbers and no other customers' details. Also returns the times and price used for a request.
 */
export async function getAvailability({ from, to }: AvailabilityQuery) {
  const settings = await loadSettings();
  const tz = settings.timezone;
  const start = parseDateKey(from, tz);
  const end = parseDateKey(to, tz);
  if (!start || !end || end.getTime() <= start.getTime()) {
    throw AppError.validation('from and to must be YYYY-MM-DD with to after from.');
  }
  const bounds: Date[] = [start];
  while (bounds.length <= MAX_AVAILABILITY_DAYS && (bounds[bounds.length - 1] as Date).getTime() < end.getTime()) {
    bounds.push(addLocalDays(start, bounds.length, tz));
  }
  const count = bounds.length - 1;
  const rangeEnd = bounds[count] as Date;
  const docs = await BookingModel.find(
    { status: { $in: OCCUPYING_STATUSES }, checkIn: { $lt: rangeEnd }, checkOut: { $gt: start } },
    { checkIn: 1, checkOut: 1, status: 1 },
  ).lean();
  const stays: Stay[] = docs.map((b) => ({ id: b._id.toHexString(), checkIn: b.checkIn, checkOut: b.checkOut, status: b.status }));
  const todayStart = startOfLocalDay(now(), tz).getTime();
  const { capacityOf, closed } = await capacityByDay(localDateKey(start, tz), localDateKey(addLocalDays(rangeEnd, -1, tz), tz));

  const days = Array.from({ length: count }, (_, i) => {
    const dayStart = bounds[i] as Date;
    const dayEnd = bounds[i + 1] as Date;
    const date = localDateKey(dayStart, tz);
    if (dayStart.getTime() < todayStart) return { date, status: 'past' as DayAvailability };
    if (closed(date)) return { date, status: 'closed' as DayAvailability };
    const capacity = capacityOf(date);
    const free = capacity - peakOccupancy(stays, dayStart, dayEnd, OCCUPYING_STATUSES);
    const status: DayAvailability = free <= 0 ? 'full' : free <= fewLeftThreshold(capacity) ? 'few' : 'available';
    return { date, status };
  });
  return {
    days,
    checkInTime: settings.defaultCheckInTime,
    checkOutTime: settings.defaultCheckOutTime,
    pricePerNight: settings.pricePerNight,
    currency: settings.currency,
    maxNights: MAX_REQUEST_NIGHTS,
  };
}
