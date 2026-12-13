import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { env } from '../../common/config/env';
import { AppError } from '../../common/errors/app-error';

function createStudentCode(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = crypto.randomBytes(6);
  return `OAUC-${Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')}`;
}

function signToken(user: { id: string; role: UserRole }): string {
  return jwt.sign({ role: user.role }, env.JWT_SECRET, { subject: user.id, expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] });
}

export async function signup(input: { email: string; password: string; full_name: string; phone?: string; role: 'student' | 'tutor' }) {
  const email = input.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');

  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);
  let studentCode: string | null = null;
  if (input.role === 'student') {
    // Retry only on the extremely unlikely student-code collision.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = createStudentCode();
      const used = await prisma.user.findUnique({ where: { studentCode: candidate }, select: { id: true } });
      if (!used) { studentCode = candidate; break; }
    }
    if (!studentCode) throw new AppError(503, 'STUDENT_CODE_UNAVAILABLE', 'Could not generate a student code. Please try again.');
  }

  try {
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email, passwordHash, fullName: input.full_name, phone: input.phone,
          role: input.role, studentCode
        }
      });
      if (input.role === 'student') await tx.studentProfile.create({ data: { userId: created.id } });
      if (input.role === 'tutor') await tx.tutorProfile.create({ data: { userId: created.id } });
      return created;
    });
    const { passwordHash: _passwordHash, ...safeUser } = user;
    return { user: safeUser, token: signToken(user) };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError(409, 'ACCOUNT_CONFLICT', 'An account with these details already exists');
    }
    throw error;
  }
}

export async function login(input: { email: string; password: string }) {
  const user = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }
  const { passwordHash: _passwordHash, ...safeUser } = user;
  return { user: safeUser, token: signToken(user) };
}
