import { Router, type RequestHandler } from 'express';
import { authUser, requireAuth, requireRole } from '../../middleware/auth.js';
import { methodNotAllowed } from '../../middleware/methodNotAllowed.js';
import { validate } from '../../middleware/validate.js';
import { now } from '../../utils/clock.js';
import { created, ok } from '../../utils/respond.js';
import { idParams } from '../../utils/schemas.js';
import { localDateKey } from '../../utils/time.js';
import { loadSettings } from '../settings/settings.service.js';
import { createDateRuleBody, listDateRulesQuery, type CreateDateRuleBody, type ListDateRulesQuery } from './calendar.schema.js';
import * as service from './calendar.service.js';

const listAll: RequestHandler = async (req, res) => {
  const { timezone } = await loadSettings();
  ok(res, await service.listDateRules(req.query as ListDateRulesQuery, localDateKey(now(), timezone)));
};
const create: RequestHandler = async (req, res) => created(res, await service.createDateRule(authUser(req), req.body as CreateDateRuleBody));
const remove: RequestHandler<{ id: string }> = async (req, res) => ok(res, await service.deleteDateRule(req.params.id));

/** /calendar-rules - closed dates and special capacity. Read: admin + staff. Change: admin. */
export const calendarRulesRouter = Router();
calendarRulesRouter
  .route('/')
  .get(requireAuth, requireRole('admin', 'staff'), validate({ query: listDateRulesQuery }), listAll)
  .post(requireAuth, requireRole('admin'), validate({ body: createDateRuleBody }), create)
  .all(methodNotAllowed);
calendarRulesRouter
  .route('/:id')
  .delete(requireAuth, requireRole('admin'), validate({ params: idParams }), remove)
  .all(methodNotAllowed);
