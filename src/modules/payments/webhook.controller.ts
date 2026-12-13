import type { Request, Response } from 'express';
import { PaymentEventSource } from '@prisma/client';
import { env } from '../../common/config/env';
import { logger } from '../../common/config/logger';
import { novacClient } from '../../integrations/novac';
import { AppError } from '../../common/errors/app-error';
import { mockPaymentSchema, novacWebhookSchema } from './webhook.validation';
import { recordWebhookEvent, verifyAndApplyPayment } from './payment-processing.service';

function normaliseIp(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

export function isAllowedNovacIp(ip: string | undefined): boolean {
  if (!ip) return false;
  const allowed = env.NOVAC_WEBHOOK_IPS.split(',').map((value) => normaliseIp(value.trim())).filter(Boolean);
  return allowed.includes(normaliseIp(ip));
}

export async function webhook(req: Request, res: Response): Promise<void> {
  if (!isAllowedNovacIp(req.ip)) {
    res.status(403).json({ success: false, error: { code: 'NOVAC_IP_FORBIDDEN', message: 'Webhook source IP is not allowed' } });
    return;
  }
  const parsed = novacWebhookSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(200).json({ success: true, data: { received: true } });
    return;
  }

  const { notifyType, data } = parsed.data;
  const reference = data.transactionReference;
  let found = false;
  try {
    found = await recordWebhookEvent(reference, req.body);
  } catch (error) {
    logger.error({ error, reference }, 'Novac webhook could not be logged');
  }

  // Acknowledge before the outbound verification request. Processing continues
  // asynchronously; the recheck job recovers pending payments after transient errors.
  res.status(200).json({ success: true, data: { received: true } });
  if (found) {
    void verifyAndApplyPayment(reference, PaymentEventSource.verify, notifyType === 'reversed')
      .catch((error) => logger.error({ error, reference }, 'Novac webhook verification failed'));
  }
}

export async function mockPayment(req: Request, res: Response): Promise<void> {
  if (env.NODE_ENV === 'production' || !env.NOVAC_MOCK) {
    throw new AppError(404, 'NOT_FOUND', 'Mock payment endpoint is not available');
  }
  const { reference, status } = mockPaymentSchema.parse(req.body);
  if (typeof novacClient.setPaymentResult !== 'function') {
    throw new AppError(503, 'MOCK_CLIENT_UNAVAILABLE', 'The configured Novac client does not support mock outcomes');
  }
  novacClient.setPaymentResult(reference, status);
  const result = await verifyAndApplyPayment(reference, PaymentEventSource.verify);
  if (!result.found) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment reference was not found');
  res.status(200).json({ success: true, data: { reference, paymentStatus: result.paymentStatus } });
}
