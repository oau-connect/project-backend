import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../common/middleware/authenticate';
import { AppError } from '../../common/errors/app-error';
import { paymentReferenceSchema } from './payment.validation';
import * as service from './payment.service';

export async function status(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  const { reference } = paymentReferenceSchema.parse(req.params);
  const recheckParam = req.query.recheck;
  if (recheckParam !== undefined && recheckParam !== 'true' && recheckParam !== 'false') {
    throw new AppError(400, 'INVALID_RECHECK', 'The recheck query parameter must be true or false');
  }
  const data = await service.getPaymentStatus(reference, req.auth.userId, recheckParam === 'true');
  res.status(200).json({ success: true, data });
}
