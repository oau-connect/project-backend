import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { asyncHandler } from '../../common/middleware/async-handler';
import { authenticate, authorize } from '../../common/middleware/authenticate';
import * as controller from './checkin.controller';

export const checkinRouter = Router();
checkinRouter.use(authenticate);
checkinRouter.get('/me/timetable', authorize(UserRole.student), asyncHandler(controller.timetable));
checkinRouter.get('/me/id', authorize(UserRole.student), asyncHandler(controller.digitalId));
checkinRouter.get('/me/reminders', authorize(UserRole.student), asyncHandler(controller.reminders));
checkinRouter.post('/checkin', authorize(UserRole.tutor), asyncHandler(controller.checkin));
checkinRouter.post('/checkin/manual', authorize(UserRole.tutor), asyncHandler(controller.manualCheckin));
checkinRouter.get('/tutor/tutorials/:tutorialId/participants', authorize(UserRole.tutor), asyncHandler(controller.tutorialParticipants));
