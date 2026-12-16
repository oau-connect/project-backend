import { createHash } from 'node:crypto';
import { EnrolmentStatus, PaymentEventSource, PaymentStatus, Prisma } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { env } from '../../common/config/env';
import { novacClient } from '../../integrations/novac';
import type { NovacPaymentStatus, VerifyPaymentResult } from '../../integrations/novac/novac.types';

const DAY_MS = 86_400_000;
const reservableStatuses = [PaymentStatus.initiated, PaymentStatus.pending];

export function isNovacVerificationValid(
  verified: VerifyPaymentResult,
  expected: { reference: string; amountKobo: number; currency: string },
): boolean {
  const expectedDomain = env.NODE_ENV === 'production' ? 'live' : 'test';
  return verified.reference === expected.reference
    && Number.isFinite(verified.amountNaira)
    && verified.amountNaira === expected.amountKobo / 100
    && expected.currency === 'NGN'
    && verified.currency === expected.currency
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
    include: {
      enrolment: {
        select: { id: true, status: true, paidUntil: true, tutorialId: true },
      },
    },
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
  const valid = isNovacVerificationValid(verified, {
    reference: payment.reference,
    amountKobo: payment.amountKobo,
    currency: payment.currency,
  });
  const now = new Date();
  await prisma.paymentEvent.create({ data: {
    paymentId: payment.id,
    reference,
    source,
    rawPayload: verified.raw as Prisma.InputJsonValue,
  } });

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "tutorials" WHERE "id" = ${payment.enrolment.tutorialId}::uuid FOR UPDATE`);
    const current = await tx.payment.findUnique({
      where: { id: payment.id },
      include: {
        enrolment: {
          select: { id: true, status: true, paidUntil: true, tutorialId: true },
        },
      },
    });
    if (!current) return { paymentStatus: null, found: false };
    if (current.status === PaymentStatus.reversed ||
      current.status === PaymentStatus.reconciliation_required) {
      return { paymentStatus: current.status, found: true };
    }

    if (reversalRequested || verified.status === 'reversed') {
      if (valid && (verified.status === 'successful' || verified.status === 'reversed') &&
        current.status === PaymentStatus.successful) {
        await tx.payment.update({ where: { id: current.id }, data: { status: PaymentStatus.reversed } });
        await tx.enrolment.update({ where: { id: current.enrolmentId }, data: {
          status: EnrolmentStatus.refunded,
          paidUntil: now,
        } });
        return { paymentStatus: PaymentStatus.reversed, found: true };
      }
      if (valid && verified.status === 'reversed') {
        await tx.payment.update({
          where: { id: current.id },
          data: { status: PaymentStatus.reversed, reservationExpiresAt: null },
        });
        if (current.enrolment.status === EnrolmentStatus.pending) {
          await tx.enrolment.update({
            where: { id: current.enrolmentId },
            data: { status: EnrolmentStatus.expired },
          });
        }
        return { paymentStatus: PaymentStatus.reversed, found: true };
      }
      return { paymentStatus: current.status, found: true };
    }

    if (current.status === PaymentStatus.successful) {
      return { paymentStatus: current.status, found: true };
    }

    if (verified.status === 'successful') {
      if (!valid || !current.reservationExpiresAt || current.reservationExpiresAt <= now) {
        await tx.payment.update({
          where: { id: current.id },
          data: { status: PaymentStatus.reconciliation_required },
        });
        return { paymentStatus: PaymentStatus.reconciliation_required, found: true };
      }

      const activeEnrolment = current.enrolment.status === EnrolmentStatus.active &&
        (!current.enrolment.paidUntil || current.enrolment.paidUntil > now);
      if (current.enrolment.status === EnrolmentStatus.pending) {
        const [activeCount, otherReservationCount] = await Promise.all([
          tx.enrolment.count({
            where: {
              tutorialId: current.enrolment.tutorialId,
              status: EnrolmentStatus.active,
              OR: [{ paidUntil: null }, { paidUntil: { gt: now } }],
            },
          }),
          tx.payment.count({
            where: {
              id: { not: current.id },
              status: { in: reservableStatuses },
              reservationExpiresAt: { gt: now },
              enrolment: { tutorialId: current.enrolment.tutorialId, status: EnrolmentStatus.pending },
            },
          }),
        ]);
        const tutorial = await tx.tutorial.findUnique({
          where: { id: current.enrolment.tutorialId },
          select: { capacity: true },
        });
        if (!tutorial || (tutorial.capacity !== null && activeCount + otherReservationCount >= tutorial.capacity)) {
          await tx.payment.update({
            where: { id: current.id },
            data: { status: PaymentStatus.reconciliation_required },
          });
          return { paymentStatus: PaymentStatus.reconciliation_required, found: true };
        }
      } else if (!activeEnrolment) {
        await tx.payment.update({
          where: { id: current.id },
          data: { status: PaymentStatus.reconciliation_required },
        });
        return { paymentStatus: PaymentStatus.reconciliation_required, found: true };
      }

      const baseDate = current.enrolment.paidUntil && current.enrolment.paidUntil > now
        ? current.enrolment.paidUntil : now;
      const paidUntil = new Date(baseDate.getTime() + current.periodDaysGranted * DAY_MS);
      await tx.payment.update({
        where: { id: current.id },
        data: { status: PaymentStatus.successful, confirmedAt: now, reservationExpiresAt: null },
      });
      await tx.enrolment.update({
        where: { id: current.enrolmentId },
        data: { status: EnrolmentStatus.active, paidUntil },
      });
      return { paymentStatus: PaymentStatus.successful, found: true };
    }

    if (verified.reference === current.reference && verified.status === 'failed') {
      await tx.payment.update({
        where: { id: current.id },
        data: { status: PaymentStatus.failed, reservationExpiresAt: null },
      });
      return { paymentStatus: PaymentStatus.failed, found: true };
    }
    if (verified.reference === current.reference && (verified.status as NovacPaymentStatus) === 'abandoned') {
      await tx.payment.update({
        where: { id: current.id },
        data: { status: PaymentStatus.abandoned, reservationExpiresAt: null },
      });
      return { paymentStatus: PaymentStatus.abandoned, found: true };
    }
    if (verified.reference === current.reference &&
      (verified.status === 'pending' || verified.status === 'verification_pending')) {
      await tx.payment.update({
        where: { id: current.id },
        data: { status: PaymentStatus.pending },
      });
      return { paymentStatus: PaymentStatus.pending, found: true };
    }
    return { paymentStatus: current.status, found: true };
  });
}

export async function recordWebhookEvent(reference: string, rawPayload: unknown): Promise<boolean> {
  const payment = await prisma.payment.findUnique({ where: { reference }, select: { id: true } });
  const eventKey = createHash('sha256')
    .update(`${reference}:${canonicalJson(rawPayload)}`)
    .digest('hex');
  try {
    await prisma.paymentEvent.create({ data: {
      paymentId: payment?.id ?? null,
      reference,
      source: PaymentEventSource.webhook,
      eventKey,
      rawPayload: rawPayload as Prisma.InputJsonValue,
    } });
  } catch (error) {
    if (isUniqueConstraintError(error)) return false;
    throw error;
  }
  return Boolean(payment);
}

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([first], [second]) => first.localeCompare(second));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
