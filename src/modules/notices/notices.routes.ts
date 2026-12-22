import { Router, type RequestHandler } from 'express';
import { authUser, requireAuth, requireRole } from '../../middleware/auth.js';
import { methodNotAllowed } from '../../middleware/methodNotAllowed.js';
import { validate } from '../../middleware/validate.js';
import { created, ok } from '../../utils/respond.js';
import { idParams } from '../../utils/schemas.js';
import { createNoticeBody, updateNoticeBody, type CreateNoticeBody, type UpdateNoticeBody } from './notices.schema.js';
import * as service from './notices.service.js';

type Id = { id: string };
const listAll: RequestHandler = async (req, res) => ok(res, await service.listNotices(authUser(req)));
const create: RequestHandler = async (req, res) => created(res, await service.createNotice(authUser(req), req.body as CreateNoticeBody));
const update: RequestHandler<Id> = async (req, res) => ok(res, await service.updateNotice(req.params.id, req.body as UpdateNoticeBody));
const remove: RequestHandler<Id> = async (req, res) => ok(res, await service.deleteNotice(req.params.id));

/** /notices - the notice board. Read: anyone signed in (dog parents see current ones). Change: admin. */
export const noticesRouter = Router();
noticesRouter
  .route('/')
  .get(requireAuth, listAll)
  .post(requireAuth, requireRole('admin'), validate({ body: createNoticeBody }), create)
  .all(methodNotAllowed);
noticesRouter
  .route('/:id')
  .patch(requireAuth, requireRole('admin'), validate({ params: idParams, body: updateNoticeBody }), update)
  .delete(requireAuth, requireRole('admin'), validate({ params: idParams }), remove)
  .all(methodNotAllowed);
