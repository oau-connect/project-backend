import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { asyncHandler } from '../../common/middleware/async-handler';
import { authenticate, authorize } from '../../common/middleware/authenticate';
import * as controller from './enrolment.controller';

export const enrolmentRouter = Router();
enrolmentRouter.use(authenticate);
enrolmentRouter.post('/tutor/payout-account', authorize(UserRole.tutor), asyncHandler(controller.savePayoutAccount));
enrolmentRouter.post('/tutorials/:id/enrol', authorize(UserRole.student), asyncHandler(controller.enrol));
