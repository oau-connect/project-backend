import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { asyncHandler } from '../../common/middleware/async-handler';
import { authenticate, authorize } from '../../common/middleware/authenticate';
import * as controller from './news.controller';

export const newsRouter = Router();
newsRouter.use(authenticate);
newsRouter.post('/news', authorize(UserRole.tutor, UserRole.admin), asyncHandler(controller.create));
newsRouter.get('/news', authorize(UserRole.student), asyncHandler(controller.feed));
