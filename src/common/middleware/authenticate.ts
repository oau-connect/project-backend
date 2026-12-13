import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from '../errors/app-error';
import type { UserRole } from '@prisma/client';

export interface AuthenticatedRequest extends Request {
  auth?: { userId: string; role: UserRole };
}

export function authenticate(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
  try {
    const payload = jwt.verify(header.slice(7), env.JWT_SECRET) as jwt.JwtPayload;
    if (typeof payload.sub !== 'string' || typeof payload.role !== 'string' || !['student', 'tutor', 'admin'].includes(payload.role)) {
      return next(new AppError(401, 'INVALID_TOKEN', 'The access token is invalid'));
    }
    req.auth = { userId: payload.sub, role: payload.role as UserRole };
    next();
  } catch {
    next(new AppError(401, 'INVALID_TOKEN', 'The access token is invalid or expired'));
  }
}

export const authorize = (...roles: UserRole[]) => (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
  if (!req.auth) return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
  if (!roles.includes(req.auth.role)) return next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action'));
  next();
};
