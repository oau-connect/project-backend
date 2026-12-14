import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../src/app';
import { prisma } from '../src/common/database/prisma';
import { env } from '../src/common/config/env';

beforeEach(async () => {
  await prisma.refreshSession.deleteMany();
  await prisma.paymentEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.attendance.deleteMany();
  await prisma.enrolment.deleteMany();
  await prisma.scheduleSlot.deleteMany();
  await prisma.tutorial.deleteMany();
  await prisma.newsPost.deleteMany();
  await prisma.studentProfile.deleteMany();
  await prisma.tutorProfile.deleteMany();
  await prisma.user.deleteMany();
});

afterAll(async () => { await prisma.$disconnect(); });

describe('Stage 1 authentication and roles', () => {
  it('signs up a student, creates the student profile and returns a token', async () => {
    const response = await request(app).post('/api/v1/auth/signup').send({
      email: 'student@oau.edu.ng', matriculation_number: 'CSC/2024/118',
      password: 'strong-password', full_name: 'Test Student', role: 'student'
    });
    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data.user.studentCode).toMatch(/^OAUC-[A-Z0-9]{6}$/);
    expect(response.body.data.user.passwordHash).toBeUndefined();
    expect(response.body.data.user.matriculationNumber).toBe('CSC/2024/118');
    expect(typeof response.body.data.token).toBe('string');
    const profile = await prisma.studentProfile.findUnique({ where: { userId: response.body.data.user.id } });
    expect(profile).not.toBeNull();
  });

  it('rejects invalid signup input and duplicate email addresses', async () => {
    const invalid = await request(app).post('/api/v1/auth/signup').send({ email: 'bad', password: 'short', full_name: '', role: 'admin' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    const payload = {
      email: 'same@oau.edu.ng',
      matriculation_number: 'CSC/2024/119',
      password: 'strong-password',
      full_name: 'Student',
      role: 'student',
    };
    expect((await request(app).post('/api/v1/auth/signup').send(payload)).status).toBe(201);
    const duplicate = await request(app).post('/api/v1/auth/signup').send(payload);
    expect(duplicate.status).toBe(409);
  });

  it('logs in with valid credentials and rejects invalid credentials', async () => {
    await request(app).post('/api/v1/auth/signup').send({
      email: 'login@oau.edu.ng',
      matriculation_number: 'CSC/2024/120',
      password: 'strong-password',
      full_name: 'Login Student',
      role: 'student',
    });
    const success = await request(app).post('/api/v1/auth/login').send({
      identifier: 'csc/2024/120',
      password: 'strong-password',
    });
    expect(success.status).toBe(200);
    expect(success.body.data.token).toBeTruthy();
    const failure = await request(app).post('/api/v1/auth/login').send({
      identifier: 'CSC/2024/120',
      password: 'wrong-password',
    });
    expect(failure.status).toBe(401);
    expect(failure.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('allows authenticated students to access GET /me and blocks tutor-only role access', async () => {
    const signup = await request(app).post('/api/v1/auth/signup').send({
      email: 'role@oau.edu.ng',
      matriculation_number: 'CSC/2024/121',
      password: 'strong-password',
      full_name: 'Role Student',
      role: 'student',
    });
    const token = signup.body.data.token as string;
    const me = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.data.email).toBe('role@oau.edu.ng');

    // Exercise the role guard with a validly signed tutor token against a student-only test route.
    const tutorToken = jwt.sign({ role: 'tutor' }, env.JWT_SECRET, { subject: signup.body.data.user.id });
    const roleGuardApp = (await import('express')).default();
    const { authenticate, authorize } = await import('../src/common/middleware/authenticate');
    roleGuardApp.get('/role-test', authenticate, authorize('student'), (_req, res) => res.json({ success: true }));
    const denied = await request(roleGuardApp).get('/role-test').set('Authorization', `Bearer ${tutorToken}`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
  });

  it('requires a bearer token for GET /me and validates student profile updates', async () => {
    expect((await request(app).get('/api/v1/me')).status).toBe(401);
    const signup = await request(app).post('/api/v1/auth/signup').send({
      email: 'profile@oau.edu.ng',
      matriculation_number: 'CSC/2024/122',
      password: 'strong-password',
      full_name: 'Profile Student',
      role: 'student',
    });
    const token = signup.body.data.token as string;
    const invalid = await request(app).patch('/api/v1/me/profile').set('Authorization', `Bearer ${token}`).send({ level: 600 });
    expect(invalid.status).toBe(400);
    const valid = await request(app).patch('/api/v1/me/profile').set('Authorization', `Bearer ${token}`).send({ faculty: 'Science', level: 200, courses: ['PHY102'] });
    expect(valid.status).toBe(200);
    expect(valid.body.data.level).toBe(200);
  });
});
