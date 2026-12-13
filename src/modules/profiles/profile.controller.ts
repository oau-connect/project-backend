import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../common/middleware/authenticate';
import { AppError } from '../../common/errors/app-error';
import { profileSchemaForRole } from './profile.validation';
import * as profileService from './profile.service';

export async function getMe(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const data = await profileService.getMe(req.auth.userId);
  res.status(200).json({ success: true, data });
}

export async function updateMe(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const schema = profileSchemaForRole(req.auth.role);
  const input = schema.parse(req.body) as Record<string, unknown>;
  const data = await profileService.updateProfile(req.auth.userId, req.auth.role, input);
  res.status(200).json({ success: true, data });
}
