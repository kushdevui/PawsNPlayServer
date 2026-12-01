import { z } from 'zod';
import { isObjectId } from '../../utils/objectId.js';
import { createDogBody, updateDogBody } from '../dogs/dogs.schema.js';

/**
 * What a dog parent may set on their own dog. The owner fields come from their profile; `status` (archive)
 * and `notes` (the team's internal notes) stay with the team.
 */
const TEAM_ONLY = { ownerId: true, ownerName: true, ownerPhone: true, status: true, notes: true } as const;
export const createMyDogBody = createDogBody.omit(TEAM_ONLY);
export type CreateMyDogBody = z.infer<typeof createMyDogBody>;
export const updateMyDogBody = updateDogBody.omit(TEAM_ONLY);
export type UpdateMyDogBody = z.infer<typeof updateMyDogBody>;

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const dateKey = (message: string) =>
  z.string({ required_error: message, invalid_type_error: message }).trim().regex(DATE_KEY, message);

/** POST /me/bookings: a stay request. Dates are local YYYY-MM-DD; the facility's default times are used. */
export const requestBookingBody = z.object({
  dogId: z.string({ required_error: 'Choose a dog.', invalid_type_error: 'Choose a dog.' }).refine(isObjectId, 'Choose a dog.'),
  checkInDate: dateKey('Choose a check-in date.'),
  checkOutDate: dateKey('Choose a check-out date.'),
  notes: z.string({ invalid_type_error: 'Notes must be text.' }).trim().max(1000, 'Please keep notes under 1000 characters.').default(''),
});
export type RequestBookingBody = z.infer<typeof requestBookingBody>;

/** GET /me/bookings: `scope` upcoming (pending, confirmed, checked in) or past (checked out, cancelled). */
export const listMyBookingsQuery = z
  .object({
    scope: z.enum(['upcoming', 'past', 'all'], { errorMap: () => ({ message: 'Invalid scope.' }) }).default('all'),
  })
  .passthrough();
export type ListMyBookingsQuery = z.infer<typeof listMyBookingsQuery>;

/** GET /availability?from=YYYY-MM-DD&to=YYYY-MM-DD (`to` exclusive, at most 92 days). */
export const availabilityQuery = z
  .object({
    from: dateKey('from and to must be YYYY-MM-DD with to after from.'),
    to: dateKey('from and to must be YYYY-MM-DD with to after from.'),
  })
  .passthrough();
export type AvailabilityQuery = z.infer<typeof availabilityQuery>;
