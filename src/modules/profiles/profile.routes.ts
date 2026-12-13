import { Router } from 'express';
import { asyncHandler } from '../../common/middleware/async-handler';
import { authenticate } from '../../common/middleware/authenticate';
import * as controller from './profile.controller';

export const profileRouter = Router();
profileRouter.use(authenticate);
profileRouter.get('/me', asyncHandler(controller.getMe));
profileRouter.patch('/me/profile', asyncHandler(controller.updateMe));
