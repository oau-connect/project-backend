import type { Response } from 'express';
import { AppError } from '../../common/errors/app-error';
import type { AuthenticatedRequest } from '../../common/middleware/authenticate';
import * as service from './checkin.service';
import { checkinSchema, manualCheckinSchema, tutorialParticipantsParamsSchema } from './checkin.validation';

export async function timetable(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const data = await service.getStudentTimetable(req.auth.userId);
  res.status(200).json({ success: true, data });
}
export async function digitalId(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const data = await service.getStudentDigitalId(req.auth.userId);
  if (!data) throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student record was not found');
  res.status(200).json({ success: true, data });
}
export async function reminders(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const data = await service.getStudentReminders(req.auth.userId);
  res.status(200).json({ success: true, data });
}
export async function checkin(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const input = checkinSchema.parse(req.body);
  const data = await service.checkinWithCode(input.code, input.tutorialId, req.auth.userId);
  res.status(200).json({ success: true, data });
}
export async function manualCheckin(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const input = manualCheckinSchema.parse(req.body);
  const data = await service.checkinManually(input, req.auth.userId);
  res.status(200).json({ success: true, data });
}
export async function tutorialParticipants(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const { tutorialId } = tutorialParticipantsParamsSchema.parse(req.params);
  const data = await service.getTutorTutorialParticipants(tutorialId, req.auth.userId);
  res.status(200).json({ success: true, data });
}
