import { Router, type RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { authUser, requireAuth, requireRole } from '../../middleware/auth.js';
import { methodNotAllowed } from '../../middleware/methodNotAllowed.js';
import { createRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { parsePagination } from '../../utils/pagination.js';
import { created, list, ok } from '../../utils/respond.js';
import { idParams } from '../../utils/schemas.js';
import {
  listChecklistsQuery,
  submitChecklistBody,
  updateChecklistBody,
  type ListChecklistsQuery,
  type SubmitChecklistBody,
  type UpdateChecklistBody,
} from './checklists.schema.js';
import * as service from './checklists.service.js';

const HOUR = 60 * 60 * 1000;

// Public endpoint: same per-IP limits as the Know Your Dog questionnaire.
const perHour = createRateLimiter({ windowMs: HOUR, limit: env.QUESTIONNAIRE_RATE_PER_HOUR });
const perDay = createRateLimiter({ windowMs: 24 * HOUR, limit: env.QUESTIONNAIRE_RATE_PER_DAY });

const submit: RequestHandler = async (req, res) =>
  created(res, await service.submitChecklist(req.body as SubmitChecklistBody, { ip: req.ip, userAgent: req.get('user-agent') }));

const listAll: RequestHandler = async (req, res) => {
  const query = req.query as ListChecklistsQuery;
  const pagination = parsePagination(query);
  const { items, total } = await service.listChecklists(query, pagination);
  list(res, items, { total, page: pagination.page, limit: pagination.limit });
};
const getOne: RequestHandler<{ id: string }> = async (req, res) => ok(res, await service.getChecklist(req.params.id));
const update: RequestHandler<{ id: string }> = async (req, res) =>
  ok(res, await service.updateChecklist(authUser(req), req.params.id, req.body as UpdateChecklistBody));

export const checklistsRouter = Router();

// POST is public (the drop-off checklist page). Reading: admin + staff. Mark reviewed: admin.
checklistsRouter
  .route('/')
  .post(perHour, perDay, validate({ body: submitChecklistBody }), submit)
  .get(requireAuth, requireRole('admin', 'staff'), validate({ query: listChecklistsQuery }), listAll)
  .all(methodNotAllowed);
checklistsRouter
  .route('/:id')
  .get(requireAuth, requireRole('admin', 'staff'), validate({ params: idParams }), getOne)
  .patch(requireAuth, requireRole('admin'), validate({ params: idParams, body: updateChecklistBody }), update)
  .all(methodNotAllowed);
