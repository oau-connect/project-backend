import { PaymentEventSource, PaymentStatus } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { logger } from '../../common/config/logger';
import { verifyAndApplyPayment } from './payment-processing.service';

const MINUTE = 60_000;
const THIRTY_SECONDS = 30_000;
const TWENTY_FOUR_HOURS = 24 * 60 * MINUTE;

export async function runPaymentRecheck(now = new Date()): Promise<number> {
  const payments = await prisma.payment.findMany({
    where: {
      status: { in: [PaymentStatus.initiated, PaymentStatus.pending] },
      OR: [
        {
          createdAt: { lt: new Date(now.getTime() - THIRTY_SECONDS), gt: new Date(now.getTime() - TWENTY_FOUR_HOURS) },
        },
        { reservationExpiresAt: { lte: now } },
      ],
    },
    select: { reference: true },
  });
  for (const payment of payments) {
    try {
      await verifyAndApplyPayment(payment.reference, PaymentEventSource.recheck);
    } catch (error) {
      logger.error({ error, reference: payment.reference }, 'Payment recheck failed');
    }
  }
  return payments.length;
}

export function startPaymentRecheckJob(): NodeJS.Timeout {
  const timer = setInterval(() => {
    void runPaymentRecheck().catch((error) => logger.error({ error }, 'Payment recheck job failed'));
  }, MINUTE);
  timer.unref();
  return timer;
}
