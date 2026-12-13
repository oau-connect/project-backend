import { AttendanceMethod, EnrolmentStatus, UserRole } from '@prisma/client';

jest.mock('../src/common/database/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    tutorial: { findUnique: jest.fn() },
    enrolment: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    attendance: { findUnique: jest.fn(), create: jest.fn() },
  },
}));

import { prisma } from '../src/common/database/prisma';
import { checkinManually, checkinWithCode, createSignedStudentCode, verifySignedStudentCode } from '../src/modules/checkin/checkin.service';

const db = prisma as unknown as {
  user: { findUnique: jest.Mock };
  tutorial: { findUnique: jest.Mock };
  enrolment: { findUnique: jest.Mock; findMany: jest.Mock; update: jest.Mock };
  attendance: { findUnique: jest.Mock; create: jest.Mock };
};

const tutorId = '11111111-1111-4111-8111-111111111111';
const studentId = '22222222-2222-4222-8222-222222222222';
const tutorialId = '33333333-3333-4333-8333-333333333333';
const studentCode = 'OAUC-ABC123';
const future = new Date(Date.now() + 2 * 86_400_000);
const studentRecord = { id: studentId, fullName: 'Test Student', role: UserRole.student, studentProfile: { level: 200, department: 'Computer Science' } };

function setup() {
  jest.clearAllMocks();
  db.user.findUnique.mockImplementation(async ({ where }: { where: Record<string, string> }) => {
    if (where.studentCode === studentCode) return { id: studentId };
    if (where.id === studentId) return studentRecord;
    return null;
  });
  db.tutorial.findUnique.mockResolvedValue({ id: tutorialId, tutorId });
  db.enrolment.findUnique.mockResolvedValue({ id: 'enrolment-id', status: EnrolmentStatus.active, paidUntil: future });
  db.enrolment.update.mockResolvedValue({});
  db.attendance.findUnique.mockResolvedValue(null);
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

  it('returns ALREADY_CHECKED_IN for a second scan on the same UTC date', async () => {
    db.attendance.findUnique.mockResolvedValue({ id: 'existing-attendance' });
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
    db.attendance.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'first-attendance' });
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

  it('maps a concurrent duplicate insert to ALREADY_CHECKED_IN', async () => {
    db.attendance.create.mockRejectedValue({ code: 'P2002' });
    const result = await checkinWithCode(signedCode(), tutorialId, tutorId);
    expect(result).toMatchObject({ allowed: false, reason: 'ALREADY_CHECKED_IN' });
  });
});
