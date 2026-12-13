import { randomBytes } from 'node:crypto';
import { EnrolmentStatus, PaymentStatus, TutorialStatus } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { AppError } from '../../common/errors/app-error';
import { env } from '../../common/config/env';
import { novacClient } from '../../integrations/novac';
import type { CreatePayoutAccountInput, StartCheckoutInput } from '../../integrations/novac';

export function calculatePlatformFee(amountKobo: number, percent = env.PLATFORM_FEE_PERCENT) {
  const platformFeeKobo = Math.round(amountKobo * percent / 100);
  return { platformFeeKobo, tutorShareKobo: amountKobo - platformFeeKobo };
}

export async function savePayoutAccount(tutorId: string, input: { bank_code: string; account_number: string; account_name: string }) {
  const tutor = await prisma.user.findUnique({ where: { id: tutorId }, select: { fullName: true } });
  if (!tutor) throw new AppError(404, 'USER_NOT_FOUND', 'Tutor was not found');
  const profile = await prisma.tutorProfile.findUnique({ where: { userId: tutorId } });
  if (profile?.splitPaymentReference && profile.bankCode === input.bank_code
    && profile.accountNumber === input.account_number && profile.accountName === input.account_name) {
    return profile;
  }
  const novacInput: CreatePayoutAccountInput = {
    displayName: profile?.displayName || tutor.fullName,
    bankCode: input.bank_code,
    accountNumber: input.account_number,
    accountName: input.account_name,
    platformFeePercent: env.PLATFORM_FEE_PERCENT,
  };
  const payout = await novacClient.createPayoutAccount(novacInput);
  return prisma.tutorProfile.upsert({
    where: { userId: tutorId },
    create: {
      userId: tutorId, bankCode: input.bank_code, accountNumber: input.account_number,
      accountName: input.account_name, splitPaymentReference: payout.splitPaymentReference,
    },
    update: {
      bankCode: input.bank_code, accountNumber: input.account_number,
      accountName: input.account_name, splitPaymentReference: payout.splitPaymentReference,
    },
    select: { bankCode: true, accountNumber: true, accountName: true, splitPaymentReference: true },
  });
}

export async function startEnrolment(studentId: string, tutorialId: string) {
  const tutorial = await prisma.tutorial.findUnique({
    where: { id: tutorialId },
    include: { tutor: { select: { email: true, fullName: true, phone: true, tutorProfile: true } } },
  });
  if (!tutorial || tutorial.status !== TutorialStatus.published) {
    throw new AppError(404, 'TUTORIAL_NOT_FOUND', 'Published tutorial was not found');
  }
  const student = await prisma.user.findUnique({ where: { id: studentId }, select: { email: true, fullName: true, phone: true } });
  if (!student) throw new AppError(404, 'USER_NOT_FOUND', 'Student was not found');

  if (env.SPLIT_ENABLED && !tutorial.tutor.tutorProfile?.splitPaymentReference) {
    throw new AppError(400, 'PAYOUT_ACCOUNT_REQUIRED', 'Tutor payout account must be configured before split payments can be used');
  }

  const now = new Date();
  let enrolment = await prisma.enrolment.findUnique({
    where: { tutorialId_studentId: { tutorialId, studentId } },
  });
  if (enrolment?.status === EnrolmentStatus.active && enrolment.paidUntil && enrolment.paidUntil.getTime() > now.getTime()) {
    const daysRemaining = (enrolment.paidUntil.getTime() - now.getTime()) / 86_400_000;
    if (daysRemaining > 7) throw new AppError(409, 'ALREADY_ACTIVE', 'Your enrolment is already active');
  }
  if (enrolment?.status === EnrolmentStatus.active && (!enrolment.paidUntil || enrolment.paidUntil <= now)) {
    enrolment = await prisma.enrolment.update({ where: { id: enrolment.id }, data: { status: EnrolmentStatus.expired } });
  }

  if (!enrolment || enrolment.status === EnrolmentStatus.cancelled || enrolment.status === EnrolmentStatus.refunded) {
    const activeCount = await prisma.enrolment.count({
      where: { tutorialId, status: EnrolmentStatus.active, paidUntil: { gt: now } },
    });
    if (tutorial.capacity !== null && activeCount >= tutorial.capacity) {
      throw new AppError(409, 'FULL_CAPACITY', 'This tutorial has reached capacity');
    }
    if (enrolment) throw new AppError(409, 'ENROLMENT_NOT_RENEWABLE', 'This enrolment cannot be reused');
    enrolment = await prisma.enrolment.create({
      data: { tutorialId, studentId, status: EnrolmentStatus.pending },
    });
  }

  // A pending, expired or soon-to-expire enrolment is reused for renewal.
  const reference = randomBytes(18).toString('hex');
  const fees = calculatePlatformFee(tutorial.priceKobo);
  const payment = await prisma.payment.create({
    data: {
      enrolmentId: enrolment.id, reference, amountKobo: tutorial.priceKobo, currency: 'NGN',
      status: PaymentStatus.initiated, platformFeeKobo: fees.platformFeeKobo,
      tutorShareKobo: fees.tutorShareKobo, periodDaysGranted: tutorial.billingPeriodDays,
    },
  });

  const checkoutInput: StartCheckoutInput = {
    reference, amountKobo: tutorial.priceKobo, email: student.email,
    fullName: student.fullName, phone: student.phone, description: tutorial.title,
    enrolmentId: enrolment.id,
    splitPaymentReference: tutorial.tutor.tutorProfile?.splitPaymentReference,
    splitEnabled: env.SPLIT_ENABLED,
    platformFeePercent: env.PLATFORM_FEE_PERCENT,
  };
  try {
    const checkout = await novacClient.startCheckout(checkoutInput);
    await prisma.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.pending, checkoutUrl: checkout.checkoutUrl } });
    return { enrolmentId: enrolment.id, reference, checkoutUrl: checkout.checkoutUrl };
  } catch (error) {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.failed } });
    throw error;
  }
}
