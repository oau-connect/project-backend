import { randomBytes } from 'node:crypto';
import { EnrolmentStatus, PaymentStatus, Prisma, TutorialStatus } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { logger } from '../../common/config/logger';
import { AppError } from '../../common/errors/app-error';
import { env } from '../../common/config/env';
import { novacClient } from '../../integrations/novac';
import type { CreatePayoutAccountInput, StartCheckoutInput, StartCheckoutResult } from '../../integrations/novac';
import { isCheckoutUrlCompatible } from '../../integrations/novac/checkout-url';
import { serializePayoutAccount } from './payout-account.serialization';
import { effectivePlatformFeePercent } from '../../common/config/payment-safety';

const RESERVATION_DURATION_MS = 15 * 60 * 1000;

export function getEffectivePlatformFeePercent() {
  return effectivePlatformFeePercent(env);
}

export function calculatePlatformFee(amountKobo: number, percent = getEffectivePlatformFeePercent()) {
  const platformFeeKobo = Math.round(amountKobo * percent / 100);
  return { platformFeeKobo, tutorShareKobo: amountKobo - platformFeeKobo };
}

async function existingCheckout(tx: Prisma.TransactionClient, enrolmentId: string, now: Date) {
  const payment = await tx.payment.findFirst({
    where: {
      enrolmentId,
      status: { in: [PaymentStatus.initiated, PaymentStatus.pending] },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      reference: true,
      checkoutUrl: true,
      status: true,
      reservationExpiresAt: true,
      amountKobo: true,
      currency: true,
    },
  });
  if (!payment) return null;
  if (payment.status === PaymentStatus.pending &&
    payment.reservationExpiresAt &&
    payment.reservationExpiresAt > now &&
    payment.checkoutUrl &&
    isCheckoutUrlCompatible(payment.checkoutUrl, env.NOVAC_MOCK)) {
    return {
      reference: payment.reference,
      checkoutUrl: payment.checkoutUrl,
      paymentRequired: true,
      paymentStatus: payment.status,
      reservationExpiresAt: payment.reservationExpiresAt,
      amountKobo: payment.amountKobo,
      currency: payment.currency,
    };
  }
  if (payment.checkoutUrl && !isCheckoutUrlCompatible(payment.checkoutUrl, env.NOVAC_MOCK)) {
    throw new AppError(
      409,
      'CHECKOUT_PROVIDER_MISMATCH',
      `An unresolved payment uses a different checkout provider. Check payment status before retrying. Reference: ${payment.reference}`,
      { reference: payment.reference },
    );
  }
  throw new AppError(
    409,
    'CHECKOUT_PENDING',
    `An unresolved checkout already exists. Check its status before retrying. Reference: ${payment.reference}`,
    { reference: payment.reference },
  );
}

async function assertCapacityAvailable(tx: Prisma.TransactionClient, tutorialId: string, capacity: number | null, now: Date) {
  if (capacity === null) return;
  const [activeCount, reservedCount] = await Promise.all([
    tx.enrolment.count({
      where: {
        tutorialId,
        status: EnrolmentStatus.active,
        OR: [{ paidUntil: null }, { paidUntil: { gt: now } }],
      },
    }),
    tx.payment.count({
      where: {
        status: { in: [PaymentStatus.initiated, PaymentStatus.pending] },
        reservationExpiresAt: { gt: now },
        enrolment: { tutorialId, status: EnrolmentStatus.pending },
      },
    }),
  ]);
  if (activeCount + reservedCount >= capacity) {
    throw new AppError(409, 'FULL_CAPACITY', 'This tutorial has reached capacity');
  }
}

export async function getPayoutAccount(tutorId: string) {
  const profile = await prisma.tutorProfile.findUnique({
    where: { userId: tutorId },
    select: {
      bankCode: true,
      accountNumber: true,
      accountName: true,
      splitPaymentReference: true,
    },
  });
  return serializePayoutAccount(profile);
}

export async function savePayoutAccount(tutorId: string, input: { bank_code: string; account_number: string; account_name: string }) {
  const tutor = await prisma.user.findUnique({ where: { id: tutorId }, select: { fullName: true } });
  if (!tutor) throw new AppError(404, 'USER_NOT_FOUND', 'Tutor was not found');
  const profile = await prisma.tutorProfile.findUnique({ where: { userId: tutorId } });
  const sameAccount = profile?.bankCode === input.bank_code
    && profile.accountNumber === input.account_number
    && profile.accountName === input.account_name;
  if (sameAccount && (!env.SPLIT_ENABLED || profile?.splitPaymentReference)) {
    return serializePayoutAccount(profile);
  }
  let splitPaymentReference: string | null = null;
  if (env.SPLIT_ENABLED) {
    const novacInput: CreatePayoutAccountInput = {
      displayName: profile?.displayName || tutor.fullName,
      bankCode: input.bank_code,
      accountNumber: input.account_number,
      accountName: input.account_name,
      platformFeePercent: getEffectivePlatformFeePercent(),
    };
    const payout = await novacClient.createPayoutAccount(novacInput);
    splitPaymentReference = payout.splitPaymentReference;
  }
  await prisma.tutorProfile.upsert({
    where: { userId: tutorId },
    create: {
      userId: tutorId, bankCode: input.bank_code, accountNumber: input.account_number,
      accountName: input.account_name, splitPaymentReference,
    },
    update: {
      bankCode: input.bank_code, accountNumber: input.account_number,
      accountName: input.account_name, splitPaymentReference,
    },
  });
  return serializePayoutAccount({
    bankCode: input.bank_code,
    accountNumber: input.account_number,
    accountName: input.account_name,
    splitPaymentReference,
  });
}

export async function startEnrolment(studentId: string, tutorialId: string) {
  const student = await prisma.user.findUnique({ where: { id: studentId }, select: { email: true, fullName: true, phone: true } });
  if (!student) throw new AppError(404, 'USER_NOT_FOUND', 'Student was not found');

  const prepared = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "tutorials" WHERE "id" = ${tutorialId}::uuid FOR UPDATE`);
    const tutorial = await tx.tutorial.findUnique({
      where: { id: tutorialId },
      include: { tutor: { select: { email: true, fullName: true, phone: true, tutorProfile: true } } },
    });
    if (!tutorial || tutorial.status !== TutorialStatus.published) {
      throw new AppError(404, 'TUTORIAL_NOT_FOUND', 'Published tutorial was not found');
    }

    const now = new Date();
    let enrolment = await tx.enrolment.findUnique({
      where: { tutorialId_studentId: { tutorialId, studentId } },
    });
    const active = enrolment?.status === EnrolmentStatus.active &&
      (!enrolment.paidUntil || enrolment.paidUntil > now);
    if (active && tutorial.priceKobo === 0) {
      throw new AppError(409, 'ALREADY_ACTIVE', 'Your enrolment is already active');
    }
    if (active && enrolment?.paidUntil) {
      const daysRemaining = (enrolment.paidUntil.getTime() - now.getTime()) / 86_400_000;
      if (daysRemaining > 7) throw new AppError(409, 'ALREADY_ACTIVE', 'Your enrolment is already active');
    }
    if (enrolment?.status === EnrolmentStatus.cancelled || enrolment?.status === EnrolmentStatus.refunded) {
      throw new AppError(409, 'ENROLMENT_NOT_RENEWABLE', 'This enrolment cannot be reused');
    }

    if (enrolment) {
      const checkout = await existingCheckout(tx, enrolment.id, now);
      if (checkout) return { kind: 'existing' as const, enrolmentId: enrolment.id, checkout };
    }

    const renewal = Boolean(active);
    if (!renewal) await assertCapacityAvailable(tx, tutorialId, tutorial.capacity, now);

    if (tutorial.priceKobo === 0) {
      const paidUntil = new Date(now.getTime() + tutorial.billingPeriodDays * 86_400_000);
      const activeEnrolment = enrolment
        ? await tx.enrolment.update({
          where: { id: enrolment.id },
          data: { status: EnrolmentStatus.active, paidUntil },
        })
        : await tx.enrolment.create({
          data: { tutorialId, studentId, status: EnrolmentStatus.active, paidUntil },
        });
      return {
        kind: 'free' as const,
        enrolmentId: activeEnrolment.id,
        enrolmentStatus: activeEnrolment.status,
        paidUntil: activeEnrolment.paidUntil,
      };
    }

    if (env.SPLIT_ENABLED && !tutorial.tutor.tutorProfile?.splitPaymentReference) {
      throw new AppError(400, 'PAYOUT_ACCOUNT_REQUIRED', 'Tutor payout account must be configured before split payments can be used');
    }

    if (!enrolment) {
      enrolment = await tx.enrolment.create({
        data: { tutorialId, studentId, status: EnrolmentStatus.pending },
      });
    } else if (enrolment.status === EnrolmentStatus.expired ||
      (enrolment.status === EnrolmentStatus.active && !renewal)) {
      enrolment = await tx.enrolment.update({
        where: { id: enrolment.id },
        data: { status: EnrolmentStatus.pending },
      });
    }

    const reference = randomBytes(18).toString('hex');
    const reservationExpiresAt = new Date(now.getTime() + RESERVATION_DURATION_MS);
    const fees = calculatePlatformFee(tutorial.priceKobo);
    const payment = await tx.payment.create({
      data: {
        enrolmentId: enrolment.id, reference, amountKobo: tutorial.priceKobo, currency: 'NGN',
        status: PaymentStatus.initiated, reservationExpiresAt,
        platformFeeKobo: fees.platformFeeKobo, tutorShareKobo: fees.tutorShareKobo,
        periodDaysGranted: tutorial.billingPeriodDays,
      },
    });
    const checkoutInput: StartCheckoutInput = {
      reference, amountKobo: tutorial.priceKobo, email: student.email,
      fullName: student.fullName, phone: student.phone, description: tutorial.title,
      enrolmentId: enrolment.id,
      splitPaymentReference: tutorial.tutor.tutorProfile?.splitPaymentReference,
      splitEnabled: env.SPLIT_ENABLED,
      platformFeePercent: getEffectivePlatformFeePercent(),
    };
    return {
      kind: 'created' as const,
      enrolmentId: enrolment.id,
      paymentId: payment.id,
      reference,
      reservationExpiresAt,
      checkoutInput,
    };
  });

  if (prepared.kind === 'free') {
    return {
      enrolmentId: prepared.enrolmentId,
      paymentRequired: false,
      enrolmentStatus: prepared.enrolmentStatus,
      paidUntil: prepared.paidUntil,
    };
  }
  if (prepared.kind === 'existing') return { enrolmentId: prepared.enrolmentId, ...prepared.checkout };

  let checkout: StartCheckoutResult;
  try {
    checkout = await novacClient.startCheckout(prepared.checkoutInput);
  } catch (error) {
    logger.error({
      reference: prepared.reference,
      errorType: error instanceof Error ? error.name : typeof error,
    }, 'Novac checkout initialization did not return a confirmed result');
    throw new AppError(
      502,
      'CHECKOUT_INITIALIZATION_UNCONFIRMED',
      `Checkout could not be confirmed. Do not start another payment yet. Check payment status or contact support with reference: ${prepared.reference}`,
      { reference: prepared.reference },
    );
  }
  if (!isCheckoutUrlCompatible(checkout.checkoutUrl, env.NOVAC_MOCK)) {
    throw new AppError(
      502,
      'CHECKOUT_PROVIDER_MISMATCH',
      `The checkout provider returned an incompatible destination. Do not retry until payment status is checked. Reference: ${prepared.reference}`,
      { reference: prepared.reference },
    );
  }
  await prisma.payment.update({
    where: { id: prepared.paymentId },
    data: { status: PaymentStatus.pending, checkoutUrl: checkout.checkoutUrl },
  });
  return {
    enrolmentId: prepared.enrolmentId,
    reference: prepared.reference,
    checkoutUrl: checkout.checkoutUrl,
    paymentRequired: true,
    paymentStatus: PaymentStatus.pending,
    reservationExpiresAt: prepared.reservationExpiresAt,
    amountKobo: prepared.checkoutInput.amountKobo,
    currency: 'NGN',
  };
}
