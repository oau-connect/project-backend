import { AttendanceMethod, EnrolmentStatus, UserRole } from '@prisma/client';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../src/app';
import { env } from '../src/common/config/env';

jest.mock('../src/common/database/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    tutorial: { findUnique: jest.fn(), findFirst: jest.fn() },
    enrolment: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    attendance: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn() },
  },
}));

import { prisma } from '../src/common/database/prisma';
import {
  checkinManually, checkinWithCode, createSignedStudentCode, getLagosDayWindow,
  getTutorTutorialParticipants, verifySignedStudentCode,
} from '../src/modules/checkin/checkin.service';

const db = prisma as unknown as {
  user: { findUnique: jest.Mock };
  tutorial: { findUnique: jest.Mock; findFirst: jest.Mock };
  enrolment: { findUnique: jest.Mock; findMany: jest.Mock; update: jest.Mock };
  attendance: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock };
};

const tutorId = '11111111-1111-4111-8111-111111111111';
const studentId = '22222222-2222-4222-8222-222222222222';
const tutorialId = '33333333-3333-4333-8333-333333333333';
const studentCode = 'OAUC-ABC123';
const future = new Date(Date.now() + 2 * 86_400_000);
const studentRecord = { id: studentId, fullName: 'Test Student', role: UserRole.student, studentProfile: { level: 200, department: 'Computer Science' } };
const authToken = (role: UserRole, subject = tutorId) =>
  jwt.sign({ role }, env.JWT_SECRET, { subject });

function setup() {
  jest.clearAllMocks();
  db.user.findUnique.mockImplementation(async ({ where }: { where: Record<string, string> }) => {
    if (where.studentCode === studentCode) return { id: studentId };
    if (where.id === studentId) return studentRecord;
    return null;
  });
  db.tutorial.findUnique.mockResolvedValue({ id: tutorialId, tutorId });
  db.tutorial.findFirst.mockResolvedValue({ id: tutorialId });
  db.enrolment.findUnique.mockResolvedValue({ id: 'enrolment-id', status: EnrolmentStatus.active, paidUntil: future });
  db.enrolment.findMany.mockResolvedValue([]);
  db.enrolment.update.mockResolvedValue({});
  db.attendance.findFirst.mockResolvedValue(null);
  db.attendance.findMany.mockResolvedValue([]);
  db.attendance.create.mockResolvedValue({ id: 'attendance-id' });
}

const signedCode = () => createSignedStudentCode(studentCode);

describe('Stage 6 signed digital ID and check-in', () => {
  beforeEach(setup);

  it('creates a verifiable HMAC code and rejects a tampered signature', () => {
    const code = signedCode();
    expect(verifySignedStudentCode(code)).toBe(studentCode);
    const signatureStart = code.lastIndexOf('.') + 1;
    const tampered = `${code.slice(0, signatureStart)}${code[signatureStart] === 'a' ? 'b' : 'a'}${code.slice(signatureStart + 1)}`;
    expect(verifySignedStudentCode(tampered)).toBeNull();
    expect(verifySignedStudentCode('not-a-signed-code')).toBeNull();
  });

  it('returns INVALID_CODE for a tampered QR code', async () => {
    const code = signedCode();
    const result = await checkinWithCode(`${code.slice(0, -1)}x`, tutorialId, tutorId);
    expect(result).toEqual({ allowed: false, reason: 'INVALID_CODE', student: null });
    expect(db.attendance.create).not.toHaveBeenCalled();
  });

  it('returns NOT_YOUR_TUTORIAL when a tutor scans for a tutorial they do not own', async () => {
    db.tutorial.findUnique.mockResolvedValue({ id: tutorialId, tutorId: '44444444-4444-4444-8444-444444444444' });
    const result = await checkinWithCode(signedCode(), tutorialId, tutorId);
    expect(result).toMatchObject({ allowed: false, reason: 'NOT_YOUR_TUTORIAL' });
    expect(db.attendance.create).not.toHaveBeenCalled();
  });

  it('returns NOT_ENROLLED when the student has no active enrolment', async () => {
    db.enrolment.findUnique.mockResolvedValue(null);
    const result = await checkinWithCode(signedCode(), tutorialId, tutorId);
    expect(result).toMatchObject({ allowed: false, reason: 'NOT_ENROLLED' });
  });

  it('returns EXPIRED and records the expired enrolment status when paid_until has passed', async () => {
    db.enrolment.findUnique.mockResolvedValue({ id: 'enrolment-id', status: EnrolmentStatus.active, paidUntil: new Date(Date.now() - 1000) });
    const result = await checkinWithCode(signedCode(), tutorialId, tutorId);
    expect(result).toMatchObject({ allowed: false, reason: 'EXPIRED' });
    expect(db.enrolment.update).toHaveBeenCalledWith({ where: { id: 'enrolment-id' }, data: { status: EnrolmentStatus.expired } });
  });

  it('returns ALREADY_CHECKED_IN for a second scan on the same Lagos date', async () => {
    db.attendance.findFirst.mockResolvedValue({ id: 'existing-attendance' });
    const result = await checkinWithCode(signedCode(), tutorialId, tutorId);
    expect(result).toMatchObject({ allowed: false, reason: 'ALREADY_CHECKED_IN' });
    expect(db.attendance.create).not.toHaveBeenCalled();
  });

  it('records a valid QR check-in', async () => {
    const result = await checkinWithCode(signedCode(), tutorialId, tutorId);
    expect(result).toEqual({ allowed: true, reason: null, student: { name: 'Test Student', level: 200, department: 'Computer Science' } });
    expect(db.attendance.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      enrolmentId: 'enrolment-id', tutorialId, studentId, recordedBy: tutorId,
      method: AttendanceMethod.qr, classDate: expect.any(Date),
    }) });
  });

  it('allows the first check-in and rejects a repeat check-in later the same day', async () => {
    db.attendance.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'first-attendance' });
    const first = await checkinWithCode(signedCode(), tutorialId, tutorId);
    const second = await checkinWithCode(signedCode(), tutorialId, tutorId);
    expect(first.allowed).toBe(true);
    expect(second).toMatchObject({ allowed: false, reason: 'ALREADY_CHECKED_IN' });
    expect(db.attendance.create).toHaveBeenCalledTimes(1);
  });

  it('uses the same eligibility rules for manual check-in and records method manual', async () => {
    const result = await checkinManually({ studentCode, tutorialId }, tutorId);
    expect(result.allowed).toBe(true);
    expect(db.attendance.create).toHaveBeenCalledWith({ data: expect.objectContaining({ method: AttendanceMethod.manual }) });
  });

  it('rejects an unknown student code for manual check-in without recording attendance', async () => {
    const result = await checkinManually({ studentCode: 'UNKNOWN', tutorialId }, tutorId);
    expect(result).toMatchObject({ allowed: false, reason: 'INVALID_CODE' });
    expect(db.attendance.create).not.toHaveBeenCalled();
  });

  it('maps a concurrent duplicate insert to ALREADY_CHECKED_IN', async () => {
    db.attendance.create.mockRejectedValue({ code: 'P2002' });
    const result = await checkinWithCode(signedCode(), tutorialId, tutorId);
    expect(result).toMatchObject({ allowed: false, reason: 'ALREADY_CHECKED_IN' });
  });

  it('returns HTTP 200 without implying acceptance when a signed code is invalid', async () => {
    const response = await request(app).post('/api/v1/checkin')
      .set('Authorization', `Bearer ${authToken(UserRole.tutor)}`)
      .send({ code: 'invalid-code', tutorialId });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, data: { allowed: false, reason: 'INVALID_CODE', student: null } });
    expect(db.attendance.create).not.toHaveBeenCalled();
  });

  it('calculates the Lagos attendance day from the recorded instant', () => {
    const window = getLagosDayWindow(new Date('2026-12-15T23:30:00.000Z'));
    expect(window).toEqual({
      date: '2026-12-16',
      start: new Date('2026-12-15T23:00:00.000Z'),
      end: new Date('2026-12-16T23:00:00.000Z'),
    });
  });

  it('lists only active participants with minimal academic data and Lagos-day attendance', async () => {
    const secondStudentId = '55555555-5555-4555-8555-555555555555';
    const now = new Date('2026-12-15T23:30:00.000Z');
    db.enrolment.findMany.mockResolvedValue([
      {
        student: {
          id: studentId, fullName: 'Ada Student', studentCode: 'OAUC-ADA',
          studentProfile: { level: 200, department: 'Computer Science' },
        },
        attendance: [{ createdAt: new Date('2026-12-15T23:20:00.000Z'), method: AttendanceMethod.qr }],
      },
      {
        student: {
          id: secondStudentId, fullName: 'Bola Student', studentCode: null,
          studentProfile: null,
        },
        attendance: [],
      },
    ]);
    db.attendance.findMany.mockResolvedValue([{ studentId }, { studentId }]);

    const result = await getTutorTutorialParticipants(tutorialId, tutorId, now);

    expect(result).toEqual({
      tutorialId,
      attendanceDate: '2026-12-16',
      totalEnrolled: 2,
      checkedInToday: 1,
      absentToday: 1,
      participants: [
        {
          studentId,
          studentCode: 'OAUC-ADA',
          fullName: 'Ada Student',
          level: 200,
          department: 'Computer Science',
          attendanceStatus: 'checked_in',
          attendanceHistory: [{ createdAt: new Date('2026-12-15T23:20:00.000Z'), method: AttendanceMethod.qr }],
        },
        {
          studentId: secondStudentId,
          studentCode: null,
          fullName: 'Bola Student',
          level: null,
          department: null,
          attendanceStatus: 'absent',
          attendanceHistory: [],
        },
      ],
    });
    expect(db.enrolment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        tutorialId,
        status: EnrolmentStatus.active,
        paidUntil: { gt: now },
        student: { is: { role: UserRole.student } },
      },
    }));
    expect(db.attendance.findMany).toHaveBeenCalledWith({
      where: {
        tutorialId,
        createdAt: { gte: new Date('2026-12-15T23:00:00.000Z'), lt: new Date('2026-12-16T23:00:00.000Z') },
      },
      select: { studentId: true },
    });
    expect(JSON.stringify(result)).not.toMatch(/password|email|phone|payment/i);
  });

  it('hides another tutor participant roster and rejects non-tutor access', async () => {
    db.tutorial.findFirst.mockResolvedValue(null);
    const notOwned = await request(app).get(`/api/v1/tutor/tutorials/${tutorialId}/participants`)
      .set('Authorization', `Bearer ${authToken(UserRole.tutor)}`);
    expect(notOwned.status).toBe(404);
    expect(db.tutorial.findFirst).toHaveBeenCalledWith({
      where: { id: tutorialId, tutorId },
      select: { id: true },
    });
    expect(db.enrolment.findMany).not.toHaveBeenCalled();

    const studentDenied = await request(app).get(`/api/v1/tutor/tutorials/${tutorialId}/participants`)
      .set('Authorization', `Bearer ${authToken(UserRole.student, studentId)}`);
    expect(studentDenied.status).toBe(403);
    expect(db.enrolment.findMany).not.toHaveBeenCalled();

    const unauthenticated = await request(app).get(`/api/v1/tutor/tutorials/${tutorialId}/participants`);
    expect(unauthenticated.status).toBe(401);
  });
});

describe('Lagos attendance across QR, manual and roster flows', () => {
  type Row = { enrolmentId: string; createdAt: Date; classDate: Date; method: AttendanceMethod };
  let rows: Row[];
  const manual = () => checkinManually({ studentCode, tutorialId }, tutorId);
  const scan = () => checkinWithCode(signedCode(), tutorialId, tutorId);
  const at = (iso: string) => jest.setSystemTime(new Date(iso));
  const within = (row: Row, range: { gte: Date; lt: Date }) =>
    row.createdAt >= range.gte && row.createdAt < range.lt;

  beforeEach(() => {
    setup();
    jest.useFakeTimers();
    at('2026-12-15T23:30:00Z');
    db.enrolment.findUnique.mockResolvedValue({ id: 'enrolment-id', status: EnrolmentStatus.active, paidUntil: new Date('2099-01-01') });
    rows = [];
    db.attendance.findFirst.mockImplementation(async ({ where }) =>
      rows.find(row => row.enrolmentId === where.enrolmentId && within(row, where.createdAt)) ?? null);
    db.attendance.create.mockImplementation(async ({ data }: { data: Row }) => {
      if (rows.some(row => row.enrolmentId === data.enrolmentId && +row.classDate === +data.classDate)) {
        throw Object.assign(new Error('duplicate'), { code: 'P2002' });
      }
      rows.push(data);
    });
    db.attendance.findMany.mockImplementation(async ({ where }) =>
      rows.filter(row => within(row, where.createdAt)).map(() => ({ studentId })));
    db.enrolment.findMany.mockImplementation(async () => [{
      student: { ...studentRecord, studentCode }, attendance: rows.slice().reverse(),
    }]);
  });

  afterEach(() => jest.useRealTimers());

  it.each([
    ['QR then QR', scan, scan], ['manual then manual', manual, manual], ['QR then manual', scan, manual],
  ] as const)('allows one check-in across 01:00 Lagos for %s', async (_label, first, second) => {
    at('2026-12-15T23:59:59.999Z');
    expect((await first()).allowed).toBe(true);
    at('2026-12-16T00:00:00Z');
    expect((await second()).reason).toBe('ALREADY_CHECKED_IN');
    expect(rows).toHaveLength(1);
    expect(rows[0].classDate.toISOString()).toBe('2026-12-16T00:00:00.000Z');
    expect(await getTutorTutorialParticipants(tutorialId, tutorId)).toMatchObject({
      attendanceDate: '2026-12-16', checkedInToday: 1, absentToday: 0,
      participants: [{ attendanceStatus: 'checked_in' }],
    });
  });

  it('opens a new attendance day at Lagos midnight and retains both history entries', async () => {
    at('2026-12-15T22:59:59.999Z');
    expect((await scan()).allowed).toBe(true);
    at('2026-12-15T23:00:00Z');
    expect((await getTutorTutorialParticipants(tutorialId, tutorId)).absentToday).toBe(1);
    expect((await manual()).allowed).toBe(true);
    expect(rows.map(row => row.classDate.toISOString().slice(0, 10))).toEqual(['2026-12-15', '2026-12-16']);
    const roster = await getTutorTutorialParticipants(tutorialId, tutorId);
    expect(roster.checkedInToday).toBe(1);
    expect(roster.participants[0].attendanceHistory).toEqual(rows.slice().reverse().map(({ createdAt, method }) => ({ createdAt, method })));
  });

  it('recognizes an early-morning legacy UTC key by its timestamp without rewriting history', async () => {
    const legacy = { enrolmentId: 'enrolment-id', createdAt: new Date('2026-12-15T23:10:00Z'),
      classDate: new Date('2026-12-15'), method: AttendanceMethod.manual };
    rows.push(legacy);
    expect((await scan()).reason).toBe('ALREADY_CHECKED_IN');
    expect((await getTutorTutorialParticipants(tutorialId, tutorId)).checkedInToday).toBe(1);
    at('2026-12-16T23:00:00Z');
    expect((await manual()).allowed).toBe(true);
    expect(rows[0]).toEqual(legacy);
  });

  it('lets the unique daily key settle simultaneous QR and manual writes', async () => {
    const results = await Promise.all([scan(), manual()]);
    expect(db.attendance.create).toHaveBeenCalledTimes(2);
    expect(results.filter(result => result.allowed)).toHaveLength(1);
    expect(results.filter(result => result.reason === 'ALREADY_CHECKED_IN')).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });
});
