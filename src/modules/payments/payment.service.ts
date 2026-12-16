import { PaymentEventSource, PaymentStatus } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { AppError } from '../../common/errors/app-error';
import { verifyAndApplyPayment } from './payment-processing.service';

const statusesToVerify: PaymentStatus[] = [PaymentStatus.initiated, PaymentStatus.pending];
const statusesThatCanBeRechecked = new Set<string>([
  'initiated',
  'pending',
  'failed',
  'abandoned',
  'expired',
]);
const MIN_VERIFICATION_INTERVAL_MS = 10_000;

export async function getPaymentStatus(reference: string, studentId: string, recheck = false) {
  const payment = await prisma.payment.findUnique({
    where: { reference },
    include: {
      enrolment: {
        select: {
          studentId: true,
          status: true,
          paidUntil: true,
          tutorial: { select: { id: true, title: true, courseCode: true } },
        },
      },
    },
  });
  if (!payment) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment was not found');
  if (payment.enrolment.studentId !== studentId) throw new AppError(403, 'FORBIDDEN', 'You do not own this payment');

  const now = Date.now();
  const shouldVerifyPending = statusesToVerify.includes(payment.status) &&
    now - payment.createdAt.getTime() > 20_000;
  const shouldAllowRecheck = recheck && statusesThatCanBeRechecked.has(payment.status);
  let recentlyVerified = false;
  if (shouldVerifyPending && !shouldAllowRecheck) {
    const latestVerification = await prisma.paymentEvent.findFirst({
      where: {
        paymentId: payment.id,
        source: { in: [PaymentEventSource.verify, PaymentEventSource.recheck] },
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    recentlyVerified = Boolean(latestVerification &&
      now - latestVerification.createdAt.getTime() < MIN_VERIFICATION_INTERVAL_MS);
  }
  if (shouldAllowRecheck || (shouldVerifyPending && !recentlyVerified)) {
    await verifyAndApplyPayment(reference, PaymentEventSource.verify);
    const refreshed = await prisma.payment.findUnique({
      where: { reference },
      include: {
        enrolment: {
          select: {
            studentId: true,
            status: true,
            paidUntil: true,
            tutorial: { select: { id: true, title: true, courseCode: true } },
          },
        },
      },
    });
    if (refreshed) {
      payment.status = refreshed.status;
      payment.enrolment.status = refreshed.enrolment.status;
      payment.enrolment.paidUntil = refreshed.enrolment.paidUntil;
      payment.reservationExpiresAt = refreshed.reservationExpiresAt;
    }
  }

  const reservationExpired = Boolean(
    payment.reservationExpiresAt && payment.reservationExpiresAt.getTime() <= Date.now(),
  );
  return {
    paymentStatus: payment.status,
    enrolmentStatus: payment.enrolment.status,
    paidUntil: payment.enrolment.paidUntil,
    amountKobo: payment.amountKobo,
    currency: payment.currency,
    reservationExpiresAt: payment.reservationExpiresAt,
    reservationExpired,
    tutorial: payment.enrolment.tutorial,
  };
}
