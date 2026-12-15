import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../common/middleware/authenticate';
import { AppError } from '../../common/errors/app-error';
import {
  createTutorialSchema, publicTutorParamsSchema, tutorialListQuerySchema, updateTutorialSchema,
} from './tutorial.validation';
import * as tutorialService from './tutorial.service';

function userId(req: AuthenticatedRequest): string {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  return req.auth.userId;
}

function tutorialId(req: AuthenticatedRequest): string {
  const id = req.params.id;
  if (typeof id !== 'string' || id.length === 0) {
    throw new AppError(400, 'INVALID_TUTORIAL_ID', 'A valid tutorial ID is required');
  }
  return id;
}

export async function create(req: AuthenticatedRequest, res: Response): Promise<void> {
  const input = createTutorialSchema.parse(req.body);
  const data = await tutorialService.createTutorial(userId(req), input);
  res.status(201).json({ success: true, data });
}

export async function update(req: AuthenticatedRequest, res: Response): Promise<void> {
  const input = updateTutorialSchema.parse(req.body);
  const data = await tutorialService.updateTutorial(tutorialId(req), userId(req), input);
  res.status(200).json({ success: true, data });
}

export async function publish(req: AuthenticatedRequest, res: Response): Promise<void> {
  const data = await tutorialService.publishTutorial(tutorialId(req), userId(req));
  res.status(200).json({ success: true, data });
}

export async function close(req: AuthenticatedRequest, res: Response): Promise<void> {
  const data = await tutorialService.closeTutorial(tutorialId(req), userId(req));
  res.status(200).json({ success: true, data });
}

export async function listPublished(req: AuthenticatedRequest, res: Response): Promise<void> {
  const query = tutorialListQuerySchema.parse(req.query);
  const data = await tutorialService.listPublishedTutorials(query, {
    userId: userId(req),
    role: req.auth!.role,
  });
  res.status(200).json({ success: true, data });
}

export async function details(req: AuthenticatedRequest, res: Response): Promise<void> {
  const data = await tutorialService.getTutorialDetails(tutorialId(req), userId(req), req.auth!.role);
  res.status(200).json({ success: true, data });
}

export async function publicTutor(req: AuthenticatedRequest, res: Response): Promise<void> {
  const { id } = publicTutorParamsSchema.parse(req.params);
  const data = await tutorialService.getPublicTutorProfile(id, userId(req), req.auth!.role);
  res.status(200).json({ success: true, data });
}

export async function listMine(req: AuthenticatedRequest, res: Response): Promise<void> {
  const data = await tutorialService.listTutorTutorials(userId(req));
  res.status(200).json({ success: true, data });
}
