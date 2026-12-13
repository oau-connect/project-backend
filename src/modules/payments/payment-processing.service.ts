import { EnrolmentStatus, PaymentEventSource, PaymentStatus, Prisma } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { env } from '../../common/config/env';
import { novacClient } from '../../integrations/novac';
import type { NovacPaymentStatus, VerifyPaymentResult } from '../../integrations/novac/novac.types';

const DAY_MS = 86_400_000;

export function isNovacVerificationValid(
  verified: VerifyPaymentResult,
  expected: { reference: string; amountKobo: number },
): boolean {
  const expectedDomain = env.NODE_ENV === 'production' ? 'live' : 'test';
  return verified.reference === expected.reference
    && verified.amountNaira === expected.amountKobo / 100
    && verified.currency === 'NGN'
    && verified.domain === expectedDomain;
}

/** Apply only a result obtained from Novac's verification endpoint. */
export async function verifyAndApplyPayment(
  reference: string,
  source: PaymentEventSource,
  reversalRequested = false,
): Promise<{ paymentStatus: PaymentStatus | null; found: boolean }> {
  const payment = await prisma.payment.findUnique({
    where: { reference },
    include: { enrolment: { select: { id: true, status: true, paidUntil: true } } },
  });
  if (!payment) return { paymentStatus: null, found: false };

  let verified: VerifyPaymentResult;
  try {
    verified = await novacClient.verifyPayment(reference);
  } catch (error) {
    await prisma.paymentEvent.create({ data: {
      paymentId: payment.id,
      reference,
      source,
      rawPayload: { verificationError: error instanceof Error ? error.message : 'Unknown Novac verification error' },
    } });
    throw error;
  }
  const valid = isNovacVerificationValid(verified, { reference: payment.reference, amountKobo: payment.amountKobo });
  const now = new Date();
  // Keep the audit record outside the state transaction so a later update
  // failure cannot erase evidence that a verification request was made.
  await prisma.paymentEvent.create({ data: {
    paymentId: payment.id,
    reference,
    source,
    rawPayload: verified.raw as Prisma.InputJsonValue,
  } });

  return prisma.$transaction(async (tx) => {
    const current = await tx.payment.findUnique({
      where: { id: payment.id },
      include: { enrolment: { select: { id: true, status: true, paidUntil: true } } },
    });
    if (!current) return { paymentStatus: null, found: false };
    if (current.status === PaymentStatus.reversed) return { paymentStatus: current.status, found: true };

    // Reversal notifications are not sufficient by themselves: the payment must
    // already be successful and its reference/amount/currency/domain must verify.
    if (reversalRequested) {
      if (valid && current.status === PaymentStatus.successful) {
        await tx.payment.update({ where: { id: current.id }, data: { status: PaymentStatus.reversed } });
        await tx.enrolment.update({ where: { id: current.enrolmentId }, data: {
          status: EnrolmentStatus.refunded,
          paidUntil: now,
        } });
        return { paymentStatus: PaymentStatus.reversed, found: true };
      }
      return { paymentStatus: current.status, found: true };
    }

    // Successful/reversed are final. Failed and abandoned are deliberately
    // non-final so a later verified success can still grant the paid period.
    if (current.status === PaymentStatus.successful) return { paymentStatus: current.status, found: true };
    if (verified.status === 'successful' && valid) {
      const baseDate = current.enrolment.paidUntil && current.enrolment.paidUntil > now
        ? current.enrolment.paidUntil : now;
      const paidUntil = new Date(baseDate.getTime() + current.periodDaysGranted * DAY_MS);
      await tx.payment.update({ where: { id: current.id }, data: { status: PaymentStatus.successful, confirmedAt: now } });
      await tx.enrolment.update({ where: { id: current.enrolmentId }, data: { status: EnrolmentStatus.active, paidUntil } });
      return { paymentStatus: PaymentStatus.successful, found: true };
    }

    if (verified.reference === current.reference && verified.status === 'failed') {
      await tx.payment.update({ where: { id: current.id }, data: { status: PaymentStatus.failed } });
      return { paymentStatus: PaymentStatus.failed, found: true };
    }
    if (verified.reference === current.reference && (verified.status as NovacPaymentStatus) === 'abandoned') {
      await tx.payment.update({ where: { id: current.id }, data: { status: PaymentStatus.abandoned } });
      return { paymentStatus: PaymentStatus.abandoned, found: true };
    }
    if (verified.reference === current.reference && verified.status === 'pending') {
      await tx.payment.update({ where: { id: current.id }, data: { status: PaymentStatus.pending } });
      return { paymentStatus: PaymentStatus.pending, found: true };
    }
    // Amount/domain/currency mismatches must never confirm a payment.
    return { paymentStatus: current.status, found: true };
  });
}

export async function recordWebhookEvent(reference: string, rawPayload: unknown): Promise<boolean> {
  const payment = await prisma.payment.findUnique({ where: { reference }, select: { id: true } });
  await prisma.paymentEvent.create({ data: {
    paymentId: payment?.id ?? null,
    reference,
    source: PaymentEventSource.webhook,
    rawPayload: rawPayload as Prisma.InputJsonValue,
  } });
  return Boolean(payment);
}
