import { z } from 'zod';

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const fields = {
  title: z
    .string({ required_error: 'Enter a title.', invalid_type_error: 'Enter a title.' })
    .trim()
    .min(1, 'Enter a title.')
    .max(100, 'Please keep the title under 100 characters.'),
  message: z
    .string({ required_error: 'Enter the notice.', invalid_type_error: 'Enter the notice.' })
    .trim()
    .min(1, 'Enter the notice.')
    .max(1000, 'Please keep the notice under 1000 characters.'),
  pinned: z.boolean({ invalid_type_error: 'pinned must be true or false.' }),
  showUntil: z.string().trim().regex(DATE_KEY, 'Show until must be a date (YYYY-MM-DD).').nullable(),
};

/** POST /notices (admin). */
export const createNoticeBody = z.object({
  title: fields.title,
  message: fields.message,
  pinned: fields.pinned.default(false),
  showUntil: fields.showUntil.default(null),
});
export type CreateNoticeBody = z.infer<typeof createNoticeBody>;

/** PATCH /notices/:id (admin): any of the fields. */
export const updateNoticeBody = z.object({
  title: fields.title.optional(),
  message: fields.message.optional(),
  pinned: fields.pinned.optional(),
  showUntil: fields.showUntil.optional(),
});
export type UpdateNoticeBody = z.infer<typeof updateNoticeBody>;
