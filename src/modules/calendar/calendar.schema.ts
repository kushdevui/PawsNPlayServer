import { z } from 'zod';
import { DATE_RULE_KINDS } from './calendar.model.js';

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const dateKey = (message: string) => z.string({ required_error: message, invalid_type_error: message }).trim().regex(DATE_KEY, message);

/** POST /calendar-rules (admin). */
export const createDateRuleBody = z
  .object({
    from: dateKey('Choose a start date.'),
    to: dateKey('Choose an end date.'),
    kind: z.enum(DATE_RULE_KINDS, { errorMap: () => ({ message: 'Choose Closed or Special capacity.' }) }),
    capacity: z
      .number({ invalid_type_error: 'Capacity must be a number.' })
      .int('Capacity must be a whole number.')
      .min(0, 'Capacity cannot be negative.')
      .max(500, 'Capacity is too large.')
      .nullable()
      .optional(),
    note: z.string({ invalid_type_error: 'Note must be text.' }).trim().max(200, 'Please keep the note under 200 characters.').default(''),
  })
  .superRefine((b, ctx) => {
    if (b.to < b.from) ctx.addIssue({ code: 'custom', path: ['to'], message: 'End date must be on or after the start date.' });
    if (b.kind === 'capacity' && (b.capacity === null || b.capacity === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['capacity'], message: 'Enter how many dogs you can take on these dates.' });
    }
  });
export type CreateDateRuleBody = z.infer<typeof createDateRuleBody>;

/** GET /calendar-rules: optional window; rules overlapping [from, to] (inclusive). */
export const listDateRulesQuery = z
  .object({
    from: dateKey('from must be YYYY-MM-DD.').optional(),
    to: dateKey('to must be YYYY-MM-DD.').optional(),
  })
  .passthrough();
export type ListDateRulesQuery = z.infer<typeof listDateRulesQuery>;
