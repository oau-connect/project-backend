import { PaymentEventSource, PaymentStatus } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { AppError } from '../../common/errors/app-error';
import { verifyAndApplyPayment } from './payment-processing.service';

export async function getPaymentStatus(reference: string, studentId: string) {
  const payment = await prisma.payment.findUnique({
    where: { reference }, include: { enrolment: { select: { studentId: true, status: true, paidUntil: true } } },
  });
  if (!payment) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment was not found');
  if (payment.enrolment.studentId !== studentId) throw new AppError(403, 'FORBIDDEN', 'You do not own this payment');

  if (payment.status === PaymentStatus.pending && Date.now() - payment.createdAt.getTime() > 20_000) {
    await verifyAndApplyPayment(reference, PaymentEventSource.verify);
    const refreshed = await prisma.payment.findUnique({
      where: { reference }, include: { enrolment: { select: { studentId: true, status: true, paidUntil: true } } },
    });
    if (refreshed) {
      payment.status = refreshed.status;
      payment.enrolment.status = refreshed.enrolment.status;
      payment.enrolment.paidUntil = refreshed.enrolment.paidUntil;
    }
  }

  return {
    paymentStatus: payment.status,
    enrolmentStatus: payment.enrolment.status,
    paidUntil: payment.enrolment.paidUntil,
  };
}
