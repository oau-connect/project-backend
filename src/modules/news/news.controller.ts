import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../common/middleware/authenticate';
import { AppError } from '../../common/errors/app-error';
import { createNewsSchema, newsFeedQuerySchema } from './news.validation';
import * as newsService from './news.service';

export async function create(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const input = createNewsSchema.parse(req.body);
  const data = await newsService.createNewsPost(req.auth.userId, req.auth.role, input);
  res.status(201).json({ success: true, data });
}

export async function feed(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const query = newsFeedQuerySchema.parse(req.query);
  const data = await newsService.getTargetedNewsFeed(req.auth.userId, query);
  res.status(200).json({ success: true, data });
}
