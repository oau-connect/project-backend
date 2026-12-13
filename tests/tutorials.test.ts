import request from 'supertest';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { app } from '../src/app';
import { env } from '../src/common/config/env';

jest.mock('../src/common/database/prisma', () => ({
  prisma: {
    tutorial: {
      create: jest.fn(), findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn(),
      findFirst: jest.fn(), count: jest.fn(),
    },
    scheduleSlot: { deleteMany: jest.fn() },
    enrolment: { findUnique: jest.fn() },
    tutorProfile: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  },
}));

import { prisma } from '../src/common/database/prisma';
const db = prisma as unknown as {
  tutorial: { create: jest.Mock; findUnique: jest.Mock; update: jest.Mock; findMany: jest.Mock; findFirst: jest.Mock; count: jest.Mock };
  scheduleSlot: { deleteMany: jest.Mock };
  enrolment: { findUnique: jest.Mock };
  tutorProfile: { findUnique: jest.Mock };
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

beforeEach(() => jest.clearAllMocks());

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

  it('prevents a tutor from closing another tutor\'s tutorial', async () => {
    db.tutorial.findUnique.mockResolvedValue({ id: 'tutorial-id', tutorId: 'some-other-tutor', status: 'published' });
    const response = await request(app).post('/api/v1/tutorials/tutorial-id/close')
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`);
    expect(response.status).toBe(403);
    expect(db.tutorial.update).not.toHaveBeenCalled();
  });
});
