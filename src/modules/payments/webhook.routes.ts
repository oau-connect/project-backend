import { Router } from 'express';
import { asyncHandler } from '../../common/middleware/async-handler';
import * as controller from './webhook.controller';

export const webhookRouter = Router();
webhookRouter.post('/webhooks/novac', asyncHandler(controller.webhook));
webhookRouter.post('/dev/mock-payment', asyncHandler(controller.mockPayment));
