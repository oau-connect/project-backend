import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { asyncHandler } from '../../common/middleware/async-handler';
import { authenticate, authorize } from '../../common/middleware/authenticate';
import * as controller from './payment.controller';

export const paymentRouter = Router();
paymentRouter.use(authenticate);
paymentRouter.get('/payments/:reference/status', authorize(UserRole.student), asyncHandler(controller.status));
