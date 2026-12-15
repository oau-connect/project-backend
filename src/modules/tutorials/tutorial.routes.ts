import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { asyncHandler } from '../../common/middleware/async-handler';
import { authenticate, authorize } from '../../common/middleware/authenticate';
import * as controller from './tutorial.controller';

export const tutorialRouter = Router();
tutorialRouter.use(authenticate);
tutorialRouter.get('/tutorials', authorize(UserRole.student, UserRole.tutor), asyncHandler(controller.listPublished));
tutorialRouter.get('/tutorials/:id', authorize(UserRole.student, UserRole.tutor), asyncHandler(controller.details));
tutorialRouter.get('/tutors/:id', authorize(UserRole.student, UserRole.tutor), asyncHandler(controller.publicTutor));
tutorialRouter.post('/tutorials', authorize(UserRole.tutor), asyncHandler(controller.create));
tutorialRouter.patch('/tutorials/:id', authorize(UserRole.tutor), asyncHandler(controller.update));
tutorialRouter.post('/tutorials/:id/publish', authorize(UserRole.tutor), asyncHandler(controller.publish));
tutorialRouter.post('/tutorials/:id/close', authorize(UserRole.tutor), asyncHandler(controller.close));
tutorialRouter.get('/tutor/tutorials', authorize(UserRole.tutor), asyncHandler(controller.listMine));
