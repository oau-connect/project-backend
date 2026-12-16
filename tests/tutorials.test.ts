import request from 'supertest';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { app } from '../src/app';
import { env } from '../src/common/config/env';

jest.mock('../src/common/database/prisma', () => ({
  prisma: {
    user: { findFirst: jest.fn() },
    tutorial: {
      create: jest.fn(), findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn(),
      findFirst: jest.fn(), count: jest.fn(),
    },
    scheduleSlot: { deleteMany: jest.fn() },
    enrolment: { findUnique: jest.fn(), findMany: jest.fn() },
    payment: { findMany: jest.fn() },
    tutorProfile: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  },
}));

import { prisma } from '../src/common/database/prisma';
const db = prisma as unknown as {
  user: { findFirst: jest.Mock };
  tutorial: { create: jest.Mock; findUnique: jest.Mock; update: jest.Mock; findMany: jest.Mock; findFirst: jest.Mock; count: jest.Mock };
  scheduleSlot: { deleteMany: jest.Mock };
  enrolment: { findUnique: jest.Mock; findMany: jest.Mock };
  payment: { findMany: jest.Mock };
  tutorProfile: { findUnique: jest.Mock };
  $transaction: jest.Mock;
};

const token = (role: UserRole, subject = 'b6a3d6b0-1d8d-4a0d-8a53-1acbf4b50a11') =>
  jwt.sign({ role }, env.JWT_SECRET, { subject });
const validBody = {
  title: 'PHY 102 Tutorial',
  description: 'Introductory physics tutorial',
  course_code: 'PHY102',
  price_kobo: 150000,
  billing_period_days: 30,
  capacity: 40,
  schedule_slots: [
    { day_of_week: 1, start_time: '09:00', end_time: '10:30', location: 'LT1' },
    { day_of_week: 3, start_time: '11:00', end_time: '12:00', location: 'LT2' },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  db.$transaction.mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries));
  db.payment.findMany.mockResolvedValue([]);
});

describe('Stage 2 tutorials', () => {
  it('allows tutors to create a tutorial with schedule slots', async () => {
    db.tutorial.create.mockResolvedValue({ id: 'tutorial-id', status: 'draft', scheduleSlots: [] });
    const response = await request(app).post('/api/v1/tutorials')
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`).send(validBody);
    expect(response.status).toBe(201);
    expect(db.tutorial.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'draft',
        scheduleSlots: { create: expect.arrayContaining([
          expect.objectContaining({ dayOfWeek: 1, startTime: '09:00', endTime: '10:30' }),
        ]) },
      }),
    }));
  });

  it('blocks students from creating tutorials', async () => {
    const response = await request(app).post('/api/v1/tutorials')
      .set('Authorization', `Bearer ${token(UserRole.student)}`).send(validBody);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
    expect(db.tutorial.create).not.toHaveBeenCalled();
  });

  it('rejects negative prices', async () => {
    const response = await request(app).post('/api/v1/tutorials')
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`).send({ ...validBody, price_kobo: -1 });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details.fields).toEqual(expect.arrayContaining([
      { path: 'price_kobo', message: expect.any(String) },
    ]));
    expect(db.tutorial.create).not.toHaveBeenCalled();
  });

  it('rejects invalid time formats and end times that are not later than start times', async () => {
    const invalidFormat = await request(app).post('/api/v1/tutorials')
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`)
      .send({ ...validBody, schedule_slots: [{ ...validBody.schedule_slots[0], start_time: '9am' }] });
    const invalidRange = await request(app).post('/api/v1/tutorials')
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`)
      .send({ ...validBody, schedule_slots: [{ ...validBody.schedule_slots[0], start_time: '10:30', end_time: '09:00' }] });
    expect(invalidFormat.status).toBe(400);
    expect(invalidRange.status).toBe(400);
    expect(db.tutorial.create).not.toHaveBeenCalled();
  });

  it('rejects overlapping slots on the same day', async () => {
    const response = await request(app).post('/api/v1/tutorials')
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`).send({
        ...validBody,
        schedule_slots: [
          { day_of_week: 2, start_time: '09:00', end_time: '10:30', location: 'LT1' },
          { day_of_week: 2, start_time: '10:00', end_time: '11:00', location: 'LT2' },
        ],
      });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(db.tutorial.create).not.toHaveBeenCalled();
  });

  it('returns actual schedule availability and the authenticated student enrolment status', async () => {
    const tutorialId = '11111111-1111-4111-8111-111111111111';
    const paidUntil = new Date(Date.now() + 10 * 86_400_000);
    db.tutorial.findMany.mockResolvedValue([{
      id: tutorialId,
      capacity: 8,
      _count: { enrolments: 3 },
      tutor: { id: 'tutor-id', fullName: 'Tutor Name', tutorProfile: null },
      scheduleSlots: [{ dayOfWeek: 3, startTime: '11:00', endTime: '12:00', location: 'LT1' }],
    }]);
    db.tutorial.count.mockResolvedValue(1);
    db.payment.findMany.mockResolvedValue([
      { enrolment: { tutorialId } },
      { enrolment: { tutorialId } },
    ]);
    db.enrolment.findMany.mockResolvedValue([{
      tutorialId,
      status: 'active',
      paidUntil,
    }]);

    const response = await request(app).get('/api/v1/tutorials?search=PHY&dayOfWeek=3')
      .set('Authorization', `Bearer ${token(UserRole.student)}`);

    expect(response.status).toBe(200);
    expect(response.body.data.items[0]).toEqual(expect.objectContaining({
      enrolledCount: 3,
      remainingSeats: 3,
      enrolmentStatus: 'active',
      scheduleSlots: [expect.objectContaining({ dayOfWeek: 3, location: 'LT1' })],
    }));
    expect(db.tutorial.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        AND: expect.arrayContaining([
          expect.objectContaining({ scheduleSlots: { some: { dayOfWeek: 3 } } }),
        ]),
      }),
    }));
  });

  it('returns tutor profiles without payout fields and only published tutorials', async () => {
    const tutorId = 'b6a3d6b0-1d8d-4a0d-8a53-1acbf4b50a11';
    db.user.findFirst.mockResolvedValue({
      id: tutorId,
      fullName: 'Tutor Name',
      tutorProfile: { displayName: 'Tutor Display', bio: 'A real profile', isVerified: false },
      tutorials: [{
        id: '11111111-1111-4111-8111-111111111111',
        title: 'PHY 102',
        capacity: null,
        _count: { enrolments: 1 },
        tutor: { id: tutorId, fullName: 'Tutor Name' },
        scheduleSlots: [],
      }],
    });
    db.enrolment.findMany.mockResolvedValue([]);

    const response = await request(app).get(`/api/v1/tutors/${tutorId}`)
      .set('Authorization', `Bearer ${token(UserRole.student)}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(expect.objectContaining({
      id: tutorId,
      displayName: 'Tutor Display',
      bio: 'A real profile',
      tutorials: [expect.objectContaining({ remainingSeats: null, enrolledCount: 1 })],
    }));
    expect(JSON.stringify(response.body.data)).not.toMatch(/bankCode|accountNumber|splitPaymentReference/i);
    expect(db.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: tutorId, role: UserRole.tutor },
    }));
  });

  it('returns published tutorial details with the viewer-specific enrolment state', async () => {
    const tutorialId = '11111111-1111-4111-8111-111111111111';
    const paidUntil = new Date(Date.now() + 10 * 86_400_000);
    db.tutorial.findFirst.mockResolvedValue({
      id: tutorialId,
      title: 'PHY 102',
      capacity: 4,
      _count: { enrolments: 2 },
      tutor: { id: 'tutor-id', fullName: 'Tutor Name', tutorProfile: null },
      scheduleSlots: [],
    });
    db.enrolment.findUnique.mockResolvedValue({ status: 'active', paidUntil });

    const response = await request(app).get(`/api/v1/tutorials/${tutorialId}`)
      .set('Authorization', `Bearer ${token(UserRole.student)}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(expect.objectContaining({
      enrolledCount: 2,
      remainingSeats: 2,
      enrolmentStatus: 'active',
    }));
  });

  it('prevents a tutor from updating another tutor\'s tutorial', async () => {
    db.tutorial.findUnique.mockResolvedValue({ id: 'tutorial-id', tutorId: 'some-other-tutor', status: 'draft' });
    const response = await request(app).patch('/api/v1/tutorials/tutorial-id')
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`).send({ title: 'Changed title' });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
    expect(db.tutorial.update).not.toHaveBeenCalled();
  });

  it('prevents a tutor from publishing another tutor\'s tutorial', async () => {
    db.tutorial.findUnique.mockResolvedValue({ id: 'tutorial-id', tutorId: 'some-other-tutor', status: 'draft' });
    const response = await request(app).post('/api/v1/tutorials/tutorial-id/publish')
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`);
    expect(response.status).toBe(403);
    expect(db.tutorial.update).not.toHaveBeenCalled();
  });

  it('requires saved payout details before publishing a paid tutorial', async () => {
    const tutorialId = '11111111-1111-4111-8111-111111111111';
    db.tutorial.findUnique.mockResolvedValue({
      id: tutorialId,
      tutorId: 'b6a3d6b0-1d8d-4a0d-8a53-1acbf4b50a11',
      status: 'draft',
      priceKobo: 150000,
    });
    db.tutorProfile.findUnique.mockResolvedValue(null);

    const response = await request(app).post(`/api/v1/tutorials/${tutorialId}/publish`)
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('PAYOUT_ACCOUNT_REQUIRED');
    expect(db.tutorProfile.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'b6a3d6b0-1d8d-4a0d-8a53-1acbf4b50a11' },
    }));
    expect(db.tutorial.update).not.toHaveBeenCalled();
  });

  it('preserves free tutorial publishing without payout details', async () => {
    const tutorialId = '11111111-1111-4111-8111-111111111111';
    db.tutorial.findUnique.mockResolvedValue({
      id: tutorialId,
      tutorId: 'b6a3d6b0-1d8d-4a0d-8a53-1acbf4b50a11',
      status: 'draft',
      priceKobo: 0,
    });
    db.tutorial.update.mockResolvedValue({ id: tutorialId, status: 'published' });

    const response = await request(app).post(`/api/v1/tutorials/${tutorialId}/publish`)
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`);

    expect(response.status).toBe(200);
    expect(db.tutorProfile.findUnique).not.toHaveBeenCalled();
    expect(db.tutorial.update).toHaveBeenCalled();
  });

  it('prevents a tutor from closing another tutor\'s tutorial', async () => {
    db.tutorial.findUnique.mockResolvedValue({ id: 'tutorial-id', tutorId: 'some-other-tutor', status: 'published' });
    const response = await request(app).post('/api/v1/tutorials/tutorial-id/close')
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`);
    expect(response.status).toBe(403);
    expect(db.tutorial.update).not.toHaveBeenCalled();
  });
});
