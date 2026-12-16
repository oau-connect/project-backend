import { createHmac, timingSafeEqual } from 'node:crypto';
import { AttendanceMethod, EnrolmentStatus, UserRole } from '@prisma/client';
import { env } from '../../common/config/env';
import { prisma } from '../../common/database/prisma';
import { AppError } from '../../common/errors/app-error';

export type CheckinFailureReason = 'INVALID_CODE' | 'NOT_YOUR_TUTORIAL' | 'NOT_ENROLLED' | 'EXPIRED' | 'ALREADY_CHECKED_IN';
export type CheckinResult = { allowed: true; reason: null; student: { name: string; level: number | null; department: string | null } } |
  { allowed: false; reason: CheckinFailureReason; student: { name: string; level: number | null; department: string | null } | null };

export function createSignedStudentCode(studentCode: string): string {
  const signature = createHmac('sha256', env.ID_SIGNING_SECRET).update(studentCode).digest('base64url');
  return `${studentCode}.${signature}`;
}

export function verifySignedStudentCode(code: string): string | null {
  const separator = code.lastIndexOf('.');
  if (separator <= 0 || separator === code.length - 1) return null;
  const studentCode = code.slice(0, separator);
  const supplied = code.slice(separator + 1);
  const expected = createHmac('sha256', env.ID_SIGNING_SECRET).update(studentCode).digest();
  let actual: Buffer;
  try { actual = Buffer.from(supplied, 'base64url'); } catch { return null; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  return studentCode;
}

function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const localAsUtc = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
    Number(values.second),
  );
  return localAsUtc - date.getTime();
}

export function getLagosDayWindow(now = new Date()): { date: string; start: Date; end: Date } {
  const timeZone = 'Africa/Lagos';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const year = Number(values.year);
  const month = Number(values.month);
  const day = Number(values.day);
  const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const utcMidnight = Date.UTC(year, month - 1, day);
  const nextUtcMidnight = Date.UTC(year, month - 1, day + 1);
  const start = new Date(utcMidnight - timeZoneOffsetMs(new Date(utcMidnight), timeZone));
  const end = new Date(nextUtcMidnight - timeZoneOffsetMs(new Date(nextUtcMidnight), timeZone));
  return { date, start, end };
}

async function expireIfNeeded(enrolment: { id: string; status: EnrolmentStatus; paidUntil: Date | null }, now: Date) {
  if (enrolment.status === EnrolmentStatus.active && (!enrolment.paidUntil || enrolment.paidUntil <= now)) {
    await prisma.enrolment.update({ where: { id: enrolment.id }, data: { status: EnrolmentStatus.expired } });
    return true;
  }
  return false;
}

async function performCheckin(input: { studentId: string | null; tutorialId: string; tutorId: string; method: AttendanceMethod }): Promise<CheckinResult> {
  const tutorial = await prisma.tutorial.findUnique({ where: { id: input.tutorialId }, select: { id: true, tutorId: true } });
  if (!tutorial || tutorial.tutorId !== input.tutorId) return { allowed: false, reason: 'NOT_YOUR_TUTORIAL', student: null };
  if (!input.studentId) return { allowed: false, reason: 'INVALID_CODE', student: null };

  const student = await prisma.user.findUnique({
    where: { id: input.studentId },
    select: { id: true, fullName: true, role: true, studentProfile: { select: { level: true, department: true } } },
  });
  if (!student || student.role !== UserRole.student) return { allowed: false, reason: 'INVALID_CODE', student: null };
  const studentSummary = { name: student.fullName, level: student.studentProfile?.level ?? null, department: student.studentProfile?.department ?? null };

  const enrolment = await prisma.enrolment.findUnique({
    where: { tutorialId_studentId: { tutorialId: input.tutorialId, studentId: input.studentId } },
    select: { id: true, status: true, paidUntil: true },
  });
  if (!enrolment || enrolment.status === EnrolmentStatus.pending || enrolment.status === EnrolmentStatus.cancelled || enrolment.status === EnrolmentStatus.refunded) {
    return { allowed: false, reason: 'NOT_ENROLLED', student: studentSummary };
  }
  const now = new Date();
  const expired = await expireIfNeeded(enrolment, now);
  if (expired || enrolment.status === EnrolmentStatus.expired || !enrolment.paidUntil || enrolment.paidUntil <= now) {
    return { allowed: false, reason: 'EXPIRED', student: studentSummary };
  }

  // Historical class_date values use UTC. The recorded instant identifies their Lagos day.
  const { date, start, end } = getLagosDayWindow(now);
  const classDate = new Date(date + 'T00:00:00.000Z');
  const existing = await prisma.attendance.findFirst({
    where: { enrolmentId: enrolment.id, createdAt: { gte: start, lt: end } },
    select: { id: true },
  });
  if (existing) return { allowed: false, reason: 'ALREADY_CHECKED_IN', student: studentSummary };
  try {
    await prisma.attendance.create({ data: {
      enrolmentId: enrolment.id, tutorialId: input.tutorialId, studentId: input.studentId,
      recordedBy: input.tutorId, method: input.method, classDate, createdAt: now,
    } });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
      return { allowed: false, reason: 'ALREADY_CHECKED_IN', student: studentSummary };
    }
    throw error;
  }
  return { allowed: true, reason: null, student: studentSummary };
}

export async function checkinWithCode(code: string, tutorialId: string, tutorId: string): Promise<CheckinResult> {
  const studentCode = verifySignedStudentCode(code);
  if (!studentCode) return { allowed: false, reason: 'INVALID_CODE', student: null };
  const student = await prisma.user.findUnique({ where: { studentCode }, select: { id: true } });
  if (!student) return { allowed: false, reason: 'INVALID_CODE', student: null };
  return performCheckin({ studentId: student.id, tutorialId, tutorId, method: AttendanceMethod.qr });
}

export async function checkinManually(input: { studentCode?: string; studentId?: string; tutorialId: string }, tutorId: string): Promise<CheckinResult> {
  let studentId = input.studentId ?? null;
  if (input.studentCode) {
    const student = await prisma.user.findUnique({ where: { studentCode: input.studentCode }, select: { id: true } });
    studentId = student?.id ?? null;
  }
  return performCheckin({ studentId, tutorialId: input.tutorialId, tutorId, method: AttendanceMethod.manual });
}

export async function getStudentTimetable(studentId: string) {
  const now = new Date();
  const enrolments = await prisma.enrolment.findMany({
    where: { studentId, status: EnrolmentStatus.active },
    include: { tutorial: { select: { id: true, title: true, scheduleSlots: { orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] } } } },
    orderBy: { createdAt: 'desc' },
  });
  const items = [] as Array<{ dayOfWeek: number; tutorialId: string; tutorialTitle: string; startTime: string; endTime: string; location: string }>;
  for (const enrolment of enrolments) {
    if (!enrolment.paidUntil || enrolment.paidUntil <= now) {
      await prisma.enrolment.update({ where: { id: enrolment.id }, data: { status: EnrolmentStatus.expired } });
      continue;
    }
    for (const slot of enrolment.tutorial.scheduleSlots) items.push({
      dayOfWeek: slot.dayOfWeek, tutorialId: enrolment.tutorial.id, tutorialTitle: enrolment.tutorial.title,
      startTime: slot.startTime, endTime: slot.endTime, location: slot.location,
    });
  }
  items.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
  const grouped = Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, slots: items.filter((item) => item.dayOfWeek === dayOfWeek) })).filter((day) => day.slots.length > 0);
  return grouped;
}

export async function getStudentDigitalId(studentId: string) {
  const student = await prisma.user.findUnique({
    where: { id: studentId },
    select: { fullName: true, studentCode: true, studentProfile: { select: { level: true, department: true } } },
  });
  if (!student || !student.studentCode) return null;
  const now = new Date();
  const enrolments = await prisma.enrolment.findMany({ where: { studentId }, select: { id: true, status: true, paidUntil: true } });
  for (const item of enrolments) {
    if (item.status === EnrolmentStatus.active && (!item.paidUntil || item.paidUntil <= now)) {
      await prisma.enrolment.update({ where: { id: item.id }, data: { status: EnrolmentStatus.expired } });
    }
  }
  const active = enrolments.filter((item) => item.status === EnrolmentStatus.active && item.paidUntil && item.paidUntil > now).sort((a, b) => b.paidUntil!.getTime() - a.paidUntil!.getTime());
  return {
    fullName: student.fullName, level: student.studentProfile?.level ?? null,
    department: student.studentProfile?.department ?? null, studentCode: student.studentCode,
    qrCode: createSignedStudentCode(student.studentCode), status: active.length ? 'active' : 'inactive',
    paidUntil: active[0]?.paidUntil ?? null,
  };
}

export async function getStudentReminders(studentId: string) {
  const now = new Date();
  const until = new Date(now.getTime() + 7 * 86_400_000);
  const enrolments = await prisma.enrolment.findMany({
    where: { studentId, status: EnrolmentStatus.active },
    include: { tutorial: { select: { id: true, title: true } } },
    orderBy: { paidUntil: 'asc' },
  });
  const reminders = [] as Array<{ enrolmentId: string; tutorialId: string; tutorialTitle: string; paidUntil: Date }>;
  for (const item of enrolments) {
    if (!item.paidUntil || item.paidUntil <= now) {
      await prisma.enrolment.update({ where: { id: item.id }, data: { status: EnrolmentStatus.expired } });
      continue;
    }
    if (item.paidUntil <= until) reminders.push({ enrolmentId: item.id, tutorialId: item.tutorial.id, tutorialTitle: item.tutorial.title, paidUntil: item.paidUntil });
  }
  return reminders;
}

export async function getTutorTutorialParticipants(tutorialId: string, tutorId: string, now = new Date()) {
  const tutorial = await prisma.tutorial.findFirst({
    where: { id: tutorialId, tutorId },
    select: { id: true },
  });
  if (!tutorial) throw new AppError(404, 'TUTORIAL_NOT_FOUND', 'Tutorial not found');

  const { date, start, end } = getLagosDayWindow(now);
  const [enrolments, todaysAttendance] = await Promise.all([
    prisma.enrolment.findMany({
      where: {
        tutorialId,
        status: EnrolmentStatus.active,
        paidUntil: { gt: now },
        student: { is: { role: UserRole.student } },
      },
      select: {
        student: {
          select: {
            id: true,
            fullName: true,
            studentCode: true,
            studentProfile: { select: { level: true, department: true } },
          },
        },
        attendance: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { createdAt: true, method: true },
        },
      },
    }),
    prisma.attendance.findMany({
      where: { tutorialId, createdAt: { gte: start, lt: end } },
      select: { studentId: true },
    }),
  ]);
  const checkedInStudentIds = new Set(todaysAttendance.map(({ studentId }) => studentId));
  const participants = enrolments.map(({ student, attendance }) => ({
    studentId: student.id,
    studentCode: student.studentCode,
    fullName: student.fullName,
    level: student.studentProfile?.level ?? null,
    department: student.studentProfile?.department ?? null,
    attendanceStatus: checkedInStudentIds.has(student.id) ? 'checked_in' as const : 'absent' as const,
    attendanceHistory: attendance.map(({ createdAt, method }) => ({ createdAt, method })),
  })).sort((first, second) => first.fullName.localeCompare(second.fullName));
  const checkedInToday = participants.filter(({ attendanceStatus }) => attendanceStatus === 'checked_in').length;

  return {
    tutorialId: tutorial.id,
    attendanceDate: date,
    totalEnrolled: participants.length,
    checkedInToday,
    absentToday: participants.length - checkedInToday,
    participants,
  };
}
