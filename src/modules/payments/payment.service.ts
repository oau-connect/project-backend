import { EnrolmentStatus, PaymentStatus } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { AppError } from '../../common/errors/app-error';
import { env } from '../../common/config/env';
import { novacClient } from '../../integrations/novac';

export async function getPaymentStatus(reference: string, studentId: string) {
  const payment = await prisma.payment.findUnique({
    where: { reference }, include: { enrolment: { select: { studentId: true, status: true, paidUntil: true } } },
  });
  if (!payment) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment was not found');
  if (payment.enrolment.studentId !== studentId) throw new AppError(403, 'FORBIDDEN', 'You do not own this payment');

  if (payment.status === PaymentStatus.pending && Date.now() - payment.createdAt.getTime() > 20_000) {
    const verified = await novacClient.verifyPayment(reference);
    const expectedDomain = env.NODE_ENV === 'production' ? 'live' : 'test';
    const isVerifiedSuccess = verified.status === 'successful'
      && verified.reference === payment.reference
      && verified.amountNaira === payment.amountKobo / 100
      && verified.currency === 'NGN'
      && verified.domain === expectedDomain;

    if (isVerifiedSuccess) {
      const now = new Date();
      const baseDate = payment.enrolment.paidUntil && payment.enrolment.paidUntil > now
        ? payment.enrolment.paidUntil : now;
      const paidUntil = new Date(baseDate.getTime() + payment.periodDaysGranted * 86_400_000);
      await prisma.$transaction(async (tx) => {
        await tx.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.successful, confirmedAt: now } });
        await tx.enrolment.update({ where: { id: payment.enrolmentId }, data: { status: EnrolmentStatus.active, paidUntil } });
      });
      payment.status = PaymentStatus.successful;
      payment.enrolment.status = EnrolmentStatus.active;
      payment.enrolment.paidUntil = paidUntil;
    } else if (verified.status === 'failed' && verified.reference === payment.reference) {
      await prisma.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.failed } });
      payment.status = PaymentStatus.failed;
    }
  }

  return {
    paymentStatus: payment.status,
    enrolmentStatus: payment.enrolment.status,
    paidUntil: payment.enrolment.paidUntil,
  };
}
