import { Router } from 'express';
import { adminRouter } from './modules/admin/admin.routes.js';
import { authRouter, meRouter } from './modules/auth/auth.routes.js';
import { bookingsRouter } from './modules/bookings/bookings.routes.js';
import { checklistsRouter } from './modules/checklists/checklists.routes.js';
import { calendarRulesRouter } from './modules/calendar/calendar.routes.js';
import { availabilityRouter, myBookingsRouter, myDogsRouter } from './modules/customer/customer.routes.js';
import { noticesRouter } from './modules/notices/notices.routes.js';
import { dogsRouter } from './modules/dogs/dogs.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { questionnairesRouter } from './modules/questionnaires/questionnaires.routes.js';
import { settingsRouter } from './modules/settings/settings.routes.js';
import { uploadsRouter } from './modules/uploads/uploads.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { waiversRouter } from './modules/waivers/waivers.routes.js';

/** Everything under /api/v1 - the routes of docs/BACKEND_API_SPEC.md §13 (27 core + questionnaires + waivers + checklists + dog-parent routes). */
export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
// Dog-parent routes first so /me/dogs and /me/bookings don't reach the /me profile router.
apiRouter.use('/me/dogs', myDogsRouter);
apiRouter.use('/me/bookings', myBookingsRouter);
apiRouter.use('/me', meRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/dogs', dogsRouter);
apiRouter.use('/bookings', bookingsRouter);
apiRouter.use('/settings', settingsRouter);
apiRouter.use('/admin', adminRouter);
apiRouter.use('/uploads', uploadsRouter);
apiRouter.use('/questionnaires', questionnairesRouter);
apiRouter.use('/waivers', waiversRouter);
apiRouter.use('/checklists', checklistsRouter);
apiRouter.use('/availability', availabilityRouter);
apiRouter.use('/calendar-rules', calendarRulesRouter);
apiRouter.use('/notices', noticesRouter);
