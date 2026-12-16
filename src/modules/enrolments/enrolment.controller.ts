import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../common/middleware/authenticate';
import { AppError } from '../../common/errors/app-error';
import { payoutAccountSchema, enrolTutorialParamsSchema } from './enrolment.validation';
import * as service from './enrolment.service';

export async function savePayoutAccount(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const input = payoutAccountSchema.parse(req.body);
  const data = await service.savePayoutAccount(req.auth.userId, input);
  res.status(200).json({ success: true, data });
}

export async function getPayoutAccount(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const data = await service.getPayoutAccount(req.auth.userId);
  res.status(200).json({ success: true, data });
}

export async function enrol(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const { id } = enrolTutorialParamsSchema.parse(req.params);
  const data = await service.startEnrolment(req.auth.userId, id);
  res.status(201).json({ success: true, data });
}
