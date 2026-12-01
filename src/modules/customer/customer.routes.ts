import { Router, type RequestHandler } from 'express';
import { authUser, requireAuth, requireRole } from '../../middleware/auth.js';
import { methodNotAllowed } from '../../middleware/methodNotAllowed.js';
import { validate } from '../../middleware/validate.js';
import { created, ok } from '../../utils/respond.js';
import { idParams } from '../../utils/schemas.js';
import {
  availabilityQuery,
  createMyDogBody,
  listMyBookingsQuery,
  requestBookingBody,
  updateMyDogBody,
  type AvailabilityQuery,
  type CreateMyDogBody,
  type ListMyBookingsQuery,
  type RequestBookingBody,
  type UpdateMyDogBody,
} from './customer.schema.js';
import * as service from './customer.service.js';

type Id = { id: string };

const listDogs: RequestHandler = async (req, res) => ok(res, await service.listMyDogs(authUser(req)));
const createDog: RequestHandler = async (req, res) =>
  created(res, await service.createMyDog(authUser(req), req.body as CreateMyDogBody));
const getDog: RequestHandler<Id> = async (req, res) => ok(res, await service.getMyDog(authUser(req), req.params.id));
const updateDog: RequestHandler<Id> = async (req, res) =>
  ok(res, await service.updateMyDog(authUser(req), req.params.id, req.body as UpdateMyDogBody));

const listBookings: RequestHandler = async (req, res) =>
  ok(res, await service.listMyBookings(authUser(req), req.query as ListMyBookingsQuery));
const requestBooking: RequestHandler = async (req, res) =>
  created(res, await service.requestBooking(authUser(req), req.body as RequestBookingBody));
const getBooking: RequestHandler<Id> = async (req, res) => ok(res, await service.getMyBooking(authUser(req), req.params.id));
const cancelRequest: RequestHandler<Id> = async (req, res) =>
  ok(res, await service.cancelMyRequest(authUser(req), req.params.id));

const availability: RequestHandler = async (req, res) =>
  ok(res, await service.getAvailability(req.query as AvailabilityQuery));

/** /me/dogs - the dog parent's own dogs (role user). */
export const myDogsRouter = Router();
myDogsRouter.use(requireAuth, requireRole('user'));
myDogsRouter.route('/').get(listDogs).post(validate({ body: createMyDogBody }), createDog).all(methodNotAllowed);
myDogsRouter
  .route('/:id')
  .get(validate({ params: idParams }), getDog)
  .patch(validate({ params: idParams, body: updateMyDogBody }), updateDog)
  .all(methodNotAllowed);

/** /me/bookings - the dog parent's stays and booking requests (role user). Payments are view only. */
export const myBookingsRouter = Router();
myBookingsRouter.use(requireAuth, requireRole('user'));
myBookingsRouter
  .route('/')
  .get(validate({ query: listMyBookingsQuery }), listBookings)
  .post(validate({ body: requestBookingBody }), requestBooking)
  .all(methodNotAllowed);
myBookingsRouter.route('/:id').get(validate({ params: idParams }), getBooking).all(methodNotAllowed);
myBookingsRouter.route('/:id/cancel').post(validate({ params: idParams }), cancelRequest).all(methodNotAllowed);

/** /availability - day-level availability for any signed-in role. */
export const availabilityRouter = Router();
availabilityRouter.route('/').get(requireAuth, validate({ query: availabilityQuery }), availability).all(methodNotAllowed);
