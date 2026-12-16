import { EnrolmentStatus, PaymentStatus, TutorialStatus, UserRole, Prisma } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { AppError } from '../../common/errors/app-error';
import type { CreateTutorialInput, TutorialListQuery, UpdateTutorialInput } from './tutorial.validation';

const activeEnrolmentFilter = (now: Date): Prisma.EnrolmentWhereInput => ({
  status: EnrolmentStatus.active,
  OR: [{ paidUntil: null }, { paidUntil: { gt: now } }],
});

type ViewerEnrolment = {
  status: EnrolmentStatus;
  paidUntil: Date | null;
};

type TutorialWithAvailabilityCount = {
  capacity: number | null;
  _count: { enrolments: number };
};

function serializeTutorialAvailability<T extends TutorialWithAvailabilityCount>(
  tutorial: T,
  enrolment: ViewerEnrolment | undefined,
  now: Date,
  reservedCount = 0,
) {
  const { _count, ...publicTutorial } = tutorial;
  const enrolmentStatus = !enrolment
    ? null
    : enrolment.status === EnrolmentStatus.active &&
      (!enrolment.paidUntil || enrolment.paidUntil <= now)
      ? EnrolmentStatus.expired
      : enrolment.status;

  return {
    ...publicTutorial,
    enrolledCount: _count.enrolments,
    remainingSeats: tutorial.capacity === null
      ? null
      : Math.max(0, tutorial.capacity - _count.enrolments - reservedCount),
    enrolmentStatus,
  };
}

async function pendingReservationCounts(tutorialIds: string[], now: Date): Promise<Map<string, number>> {
  if (tutorialIds.length === 0) return new Map();
  const reservations = await prisma.payment.findMany({
    where: {
      status: { in: [PaymentStatus.initiated, PaymentStatus.pending] },
      reservationExpiresAt: { gt: now },
      enrolment: { tutorialId: { in: tutorialIds }, status: EnrolmentStatus.pending },
    },
    select: { enrolment: { select: { tutorialId: true } } },
  });
  const counts = new Map<string, number>();
  for (const reservation of reservations) {
    const tutorialId = reservation.enrolment.tutorialId;
    counts.set(tutorialId, (counts.get(tutorialId) ?? 0) + 1);
  }
  return counts;
}

async function viewerEnrolments(
  userId: string,
  role: UserRole,
  tutorialIds: string[],
): Promise<Map<string, ViewerEnrolment>> {
  if (role !== UserRole.student || tutorialIds.length === 0) return new Map();
  const enrolments = await prisma.enrolment.findMany({
    where: { studentId: userId, tutorialId: { in: tutorialIds } },
    select: { tutorialId: true, status: true, paidUntil: true },
  });
  return new Map(enrolments.map((enrolment) => [enrolment.tutorialId, enrolment]));
}

const slotData = (slots: CreateTutorialInput['schedule_slots']) => slots.map((slot) => ({
  dayOfWeek: slot.day_of_week,
  startTime: slot.start_time,
  endTime: slot.end_time,
  location: slot.location,
}));

export async function createTutorial(tutorId: string, input: CreateTutorialInput) {
  const { schedule_slots, ...tutorialData } = input;
  return prisma.tutorial.create({
    data: {
      title: tutorialData.title,
      description: tutorialData.description,
      courseCode: tutorialData.course_code,
      priceKobo: tutorialData.price_kobo,
      billingPeriodDays: tutorialData.billing_period_days,
      capacity: tutorialData.capacity,
      tutor: { connect: { id: tutorId } },
      status: TutorialStatus.draft,
      scheduleSlots: { create: slotData(schedule_slots) },
    },
    include: { scheduleSlots: true },
  });
}

async function ownedTutorial(tutorialId: string, tutorId: string) {
  const tutorial = await prisma.tutorial.findUnique({ where: { id: tutorialId } });
  if (!tutorial) throw new AppError(404, 'TUTORIAL_NOT_FOUND', 'Tutorial was not found');
  if (tutorial.tutorId !== tutorId) throw new AppError(403, 'FORBIDDEN', 'You do not own this tutorial');
  return tutorial;
}

export async function updateTutorial(tutorialId: string, tutorId: string, input: UpdateTutorialInput) {
  await ownedTutorial(tutorialId, tutorId);

  const { schedule_slots, ...fields } = input;
  const data: Prisma.TutorialUpdateInput = {};
  if (fields.title !== undefined) data.title = fields.title;
  if (fields.description !== undefined) data.description = fields.description;
  if (fields.course_code !== undefined) data.courseCode = fields.course_code;
  if (fields.price_kobo !== undefined) data.priceKobo = fields.price_kobo;
  if (fields.billing_period_days !== undefined) data.billingPeriodDays = fields.billing_period_days;
  if (fields.capacity !== undefined) data.capacity = fields.capacity;

  return prisma.$transaction(async (transaction) => {
    if (schedule_slots !== undefined) {
      await transaction.scheduleSlot.deleteMany({ where: { tutorialId } });
      data.scheduleSlots = { create: slotData(schedule_slots) };
    }
    return transaction.tutorial.update({
      where: { id: tutorialId }, data, include: { scheduleSlots: true },
    });
  });
}

export async function publishTutorial(tutorialId: string, tutorId: string) {
  const tutorial = await ownedTutorial(tutorialId, tutorId);
  if (tutorial.priceKobo > 0) {
    const payoutProfile = await prisma.tutorProfile.findUnique({
      where: { userId: tutorId },
      select: { bankCode: true, accountNumber: true, accountName: true },
    });
    if (!payoutProfile?.bankCode || !payoutProfile.accountNumber || !payoutProfile.accountName) {
      throw new AppError(400, 'PAYOUT_ACCOUNT_REQUIRED', 'Add bank details before publishing a paid tutorial');
    }
  }
  return prisma.tutorial.update({ where: { id: tutorialId }, data: { status: TutorialStatus.published }, include: { scheduleSlots: true } });
}

export async function closeTutorial(tutorialId: string, tutorId: string) {
  await ownedTutorial(tutorialId, tutorId);
  return prisma.tutorial.update({ where: { id: tutorialId }, data: { status: TutorialStatus.closed }, include: { scheduleSlots: true } });
}

export async function listPublishedTutorials(
  query: TutorialListQuery,
  viewer: { userId: string; role: UserRole },
) {
  const now = new Date();
  const where: Prisma.TutorialWhereInput = {
    status: TutorialStatus.published,
    ...(query.courseCode ? { courseCode: { equals: query.courseCode, mode: 'insensitive' } } : {}),
    ...(query.minPrice !== undefined || query.maxPrice !== undefined ? { priceKobo: {
      ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}),
      ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}),
    } } : {}),
  };
  const conditions: Prisma.TutorialWhereInput[] = [];
  if (query.search) {
    conditions.push({ OR: [
      { title: { contains: query.search, mode: 'insensitive' } },
      { description: { contains: query.search, mode: 'insensitive' } },
      { courseCode: { contains: query.search, mode: 'insensitive' } },
      { tutor: { is: { fullName: { contains: query.search, mode: 'insensitive' } } } },
      { scheduleSlots: { some: { location: { contains: query.search, mode: 'insensitive' } } } },
    ] });
  }
  if (query.dayOfWeek !== undefined) {
    conditions.push({ scheduleSlots: { some: { dayOfWeek: query.dayOfWeek } } });
  }
  if (conditions.length) where.AND = conditions;

  const [items, total] = await prisma.$transaction([
    prisma.tutorial.findMany({
      where,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      orderBy: { createdAt: 'desc' },
      include: {
        tutor: {
          select: {
            id: true,
            fullName: true,
            tutorProfile: { select: { displayName: true, bio: true, isVerified: true } },
          },
        },
        scheduleSlots: { orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
        _count: { select: { enrolments: { where: activeEnrolmentFilter(now) } } },
      },
    }),
    prisma.tutorial.count({ where }),
  ]);
  const enrolments = await viewerEnrolments(viewer.userId, viewer.role, items.map((item) => item.id));
  const reservations = await pendingReservationCounts(items.map((item) => item.id), now);
  return {
    items: items.map((item) => serializeTutorialAvailability(
      item,
      enrolments.get(item.id),
      now,
      reservations.get(item.id) ?? 0,
    )),
    page: query.page,
    limit: query.limit,
    total,
  };
}

export async function getTutorialDetails(tutorialId: string, userId: string, role: UserRole) {
  const now = new Date();
  const tutorial = await prisma.tutorial.findFirst({
    where: { id: tutorialId, status: TutorialStatus.published },
    include: {
      tutor: {
        select: {
          id: true,
          fullName: true,
          tutorProfile: { select: { displayName: true, bio: true, isVerified: true } },
        },
      },
      scheduleSlots: { orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
      _count: { select: { enrolments: { where: activeEnrolmentFilter(now) } } },
    },
  });
  if (!tutorial) throw new AppError(404, 'TUTORIAL_NOT_FOUND', 'Published tutorial was not found');
  const enrolment = role === UserRole.student
    ? await prisma.enrolment.findUnique({
      where: { tutorialId_studentId: { tutorialId, studentId: userId } },
      select: { status: true, paidUntil: true },
    })
    : null;
  const reservations = await pendingReservationCounts([tutorial.id], now);
  return serializeTutorialAvailability(tutorial, enrolment ?? undefined, now, reservations.get(tutorial.id) ?? 0);
}

export async function getPublicTutorProfile(tutorId: string, userId: string, role: UserRole) {
  const now = new Date();
  const tutor = await prisma.user.findFirst({
    where: { id: tutorId, role: UserRole.tutor },
    select: {
      id: true,
      fullName: true,
      tutorProfile: { select: { displayName: true, bio: true, isVerified: true } },
      tutorials: {
        where: { status: TutorialStatus.published },
        orderBy: { createdAt: 'desc' },
        include: {
          tutor: { select: { id: true, fullName: true } },
          scheduleSlots: { orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
          _count: { select: { enrolments: { where: activeEnrolmentFilter(now) } } },
        },
      },
    },
  });
  if (!tutor) throw new AppError(404, 'TUTOR_NOT_FOUND', 'Tutor profile was not found');

  const enrolments = await viewerEnrolments(
    userId,
    role,
    tutor.tutorials.map((tutorial) => tutorial.id),
  );
  const reservations = await pendingReservationCounts(
    tutor.tutorials.map((tutorial) => tutorial.id),
    now,
  );
  return {
    id: tutor.id,
    fullName: tutor.fullName,
    displayName: tutor.tutorProfile?.displayName || tutor.fullName,
    bio: tutor.tutorProfile?.bio ?? null,
    isVerified: tutor.tutorProfile?.isVerified ?? false,
    tutorials: tutor.tutorials.map((tutorial) =>
      serializeTutorialAvailability(
        tutorial,
        enrolments.get(tutorial.id),
        now,
        reservations.get(tutorial.id) ?? 0,
      )),
  };
}

export async function listTutorTutorials(tutorId: string) {
  return prisma.tutorial.findMany({
    where: { tutorId },
    orderBy: { createdAt: 'desc' },
    include: { scheduleSlots: true },
  });
}
