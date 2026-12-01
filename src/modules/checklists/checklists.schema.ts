import { z } from 'zod';
import { CHECKLIST_STATUSES } from './checklists.model.js';

const requiredText = (message: string, max: number) =>
  z
    .string({ required_error: message, invalid_type_error: message })
    .trim()
    .min(1, message)
    .max(max, `Please keep this under ${max} characters.`);

const CHECK = 'Please check the list and try again.';

/** One ticked (or unticked) line, as the page showed it. */
const itemSchema = z.object({
  id: z.string({ invalid_type_error: CHECK }).trim().min(1, CHECK).max(40, CHECK),
  section: z.string({ invalid_type_error: CHECK }).trim().min(1, CHECK).max(80, CHECK),
  text: z.string({ invalid_type_error: CHECK }).trim().min(1, CHECK).max(300, CHECK),
  checked: z.boolean({ invalid_type_error: CHECK, required_error: CHECK }),
});

/** POST /checklists (public JSON body). `website` is a honeypot: humans never see or fill it. */
export const submitChecklistBody = z.object({
  parentName: requiredText('Please enter your name.', 100),
  dogName: requiredText("Please enter your dog's name.", 60),
  phone: z
    .string({ required_error: 'Please enter a valid phone number.', invalid_type_error: 'Please enter a valid phone number.' })
    .trim()
    .regex(/^[0-9+\- ]{7,20}$/, 'Please enter a valid phone number.'),
  items: z
    .array(itemSchema, { required_error: CHECK, invalid_type_error: CHECK })
    .min(1, CHECK)
    .max(50, CHECK)
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length, CHECK),
  website: z.string().max(200).optional(),
});
export type SubmitChecklistBody = z.infer<typeof submitChecklistBody>;

/** GET /checklists (admin, staff). Unknown params are ignored. */
export const listChecklistsQuery = z
  .object({
    status: z.enum(CHECKLIST_STATUSES, { errorMap: () => ({ message: 'Invalid status.' }) }).optional(),
    search: z.string().trim().max(100, 'Search is too long.').optional(),
  })
  .passthrough();
export type ListChecklistsQuery = z.infer<typeof listChecklistsQuery>;

/** PATCH /checklists/:id (admin). */
export const updateChecklistBody = z.object({
  status: z.enum(CHECKLIST_STATUSES, { errorMap: () => ({ message: 'Invalid status.' }) }),
});
export type UpdateChecklistBody = z.infer<typeof updateChecklistBody>;
