import { TutorialStatus, UserRole, Prisma } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { AppError } from '../../common/errors/app-error';
import type { CreateTutorialInput, TutorialListQuery, UpdateTutorialInput } from './tutorial.validation';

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

export async function listPublishedTutorials(query: TutorialListQuery) {
  const where: Prisma.TutorialWhereInput = {
    status: TutorialStatus.published,
    ...(query.courseCode ? { courseCode: { equals: query.courseCode, mode: 'insensitive' } } : {}),
    ...(query.search ? { OR: [
      { title: { contains: query.search, mode: 'insensitive' } },
      { description: { contains: query.search, mode: 'insensitive' } },
      { courseCode: { contains: query.search, mode: 'insensitive' } },
    ] } : {}),
    ...(query.minPrice !== undefined || query.maxPrice !== undefined ? { priceKobo: {
      ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}),
      ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}),
    } } : {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.tutorial.findMany({ where, skip: (query.page - 1) * query.limit, take: query.limit, orderBy: { createdAt: 'desc' }, include: { tutor: { select: { id: true, fullName: true } }, scheduleSlots: true } }),
    prisma.tutorial.count({ where }),
  ]);
  return { items, page: query.page, limit: query.limit, total };
}

export async function getTutorialDetails(tutorialId: string, userId: string, role: UserRole) {
  const tutorial = await prisma.tutorial.findFirst({
    where: { id: tutorialId, status: TutorialStatus.published },
    include: { tutor: { select: { id: true, fullName: true } }, scheduleSlots: true },
  });
  if (!tutorial) throw new AppError(404, 'TUTORIAL_NOT_FOUND', 'Published tutorial was not found');
  const enrolment = role === UserRole.student
    ? await prisma.enrolment.findUnique({ where: { tutorialId_studentId: { tutorialId, studentId: userId } }, select: { status: true } })
    : null;
  return { ...tutorial, enrolmentStatus: enrolment?.status ?? null };
}

export async function listTutorTutorials(tutorId: string) {
  return prisma.tutorial.findMany({
    where: { tutorId },
    orderBy: { createdAt: 'desc' },
    include: { scheduleSlots: true },
  });
}
