import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { env } from '../../common/config/env';
import { AppError } from '../../common/errors/app-error';
import { validateMatriculationNumber } from './matriculation';
import { hashRefreshToken } from './session-security';
import { normalizePhoneNumber } from './phone';

function createStudentCode(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = crypto.randomBytes(6);
  return `OAUC-${Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')}`;
}

function signToken(user: { id: string; role: UserRole }): string {
  return jwt.sign({ role: user.role }, env.JWT_SECRET, {
    subject: user.id,
    expiresIn: env.JWT_EXPIRES_IN,
  });
}

function refreshLifetimeMs(): number {
  return env.REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000
}

async function createRefreshSession(userId: string) {
  const rawToken = crypto.randomBytes(32).toString('base64url')
  const tokenHash = hashRefreshToken(rawToken)
  const familyId = crypto.randomUUID()
  await prisma.refreshSession.create({
    data: {
      userId,
      familyId,
      tokenHash,
      expiresAt: new Date(Date.now() + refreshLifetimeMs()),
    },
  })
  return rawToken
}

function safeUser(user: {
  id: string
  email: string
  fullName: string
  phone: string | null
  role: UserRole
  matriculationNumber: string | null
  studentCode: string | null
  createdAt: Date
}) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    role: user.role,
    matriculationNumber: user.matriculationNumber,
    studentCode: user.studentCode,
    createdAt: user.createdAt,
  }
}

export async function signup(input: {
  email: string
  password: string
  full_name: string
  phone?: string
  matriculation_number?: string
  role: 'student' | 'tutor'
}) {
  const email = input.email.toLowerCase();
  let matriculationNumber: string | null = null
  if (input.role === 'student') {
    try {
      matriculationNumber = validateMatriculationNumber(input.matriculation_number)
    } catch (error) {
      throw new AppError(400, 'INVALID_MATRICULATION_NUMBER', (error as Error).message)
    }
  } else if (input.matriculation_number) {
    try {
      matriculationNumber = validateMatriculationNumber(input.matriculation_number)
    } catch (error) {
      throw new AppError(400, 'INVALID_MATRICULATION_NUMBER', (error as Error).message)
    }
  }

  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
  if (matriculationNumber) {
    const existingMatric = await prisma.user.findUnique({
      where: { matriculationNumber },
      select: { id: true },
    })
    if (existingMatric) throw new AppError(409, 'MATRICULATION_NUMBER_ALREADY_EXISTS', 'An account with this matriculation number already exists')
  }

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
          email, passwordHash, fullName: input.full_name, phone: normalizePhoneNumber(input.phone),
          role: input.role, matriculationNumber, studentCode
        }
      });
      if (input.role === 'student') await tx.studentProfile.create({ data: { userId: created.id } });
      if (input.role === 'tutor') await tx.tutorProfile.create({ data: { userId: created.id } });
      return created;
    });
    const token = signToken(user)
    const refreshToken = await createRefreshSession(user.id)
    return { user: safeUser(user), token, refreshToken };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const targets = error.meta?.target
      if (Array.isArray(targets) && targets.includes('matriculation_number')) {
        throw new AppError(409, 'MATRICULATION_NUMBER_ALREADY_EXISTS', 'An account with this matriculation number already exists')
      }
      if (Array.isArray(targets) && targets.includes('email')) {
        throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists')
      }
      throw new AppError(409, 'ACCOUNT_CONFLICT', 'An account with these details already exists');
    }
    throw error;
  }
}

export async function login(input: { identifier: string; password: string }) {
  const identifier = input.identifier.trim()
  let user

  if (identifier.includes('@')) {
    let email: string
    try {
      email = identifier.toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error()
    } catch {
      throw new AppError(400, 'MALFORMED_IDENTIFIER', 'Enter a valid email address or matriculation number')
    }
    user = await prisma.user.findUnique({ where: { email } })

    // Preserve access for pre-matriculation student records only through email.
    if (user?.role === UserRole.student && user.matriculationNumber !== null) user = null
  } else {
    let matriculationNumber: string
    try {
      matriculationNumber = validateMatriculationNumber(identifier)
    } catch (error) {
      throw new AppError(400, 'MALFORMED_IDENTIFIER', (error as Error).message)
    }
    user = await prisma.user.findUnique({ where: { matriculationNumber } })
  }

  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Identifier or password is incorrect');
  }
  const token = signToken(user)
  const refreshToken = await createRefreshSession(user.id)
  return { user: safeUser(user), token, refreshToken };
}

export async function refresh(rawToken: string) {
  const tokenHash = hashRefreshToken(rawToken)
  const now = new Date()
  const existing = await prisma.refreshSession.findUnique({
    where: { tokenHash },
    include: { user: true },
  })
  if (!existing) {
    throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'The refresh session is invalid or expired')
  }
  if (existing.revokedAt || existing.expiresAt <= now) {
    await prisma.refreshSession.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: now },
    })
    throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'The refresh session is invalid or expired')
  }

  const replacementRawToken = crypto.randomBytes(32).toString('base64url')
  const replacementHash = hashRefreshToken(replacementRawToken)

  let reused = false
  await prisma.$transaction(async (tx) => {
    const rotated = await tx.refreshSession.updateMany({
      where: { id: existing.id, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now, replacedByTokenHash: replacementHash },
    })
    if (rotated.count !== 1) {
      reused = true
      return
    }
    await tx.refreshSession.create({
      data: {
        userId: existing.userId,
        familyId: existing.familyId,
        tokenHash: replacementHash,
        expiresAt: new Date(now.getTime() + refreshLifetimeMs()),
      },
    })
  })

  if (reused) {
    await prisma.refreshSession.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: now },
    })
    throw new AppError(401, 'REFRESH_TOKEN_REUSE', 'The refresh session was reused or revoked')
  }

  return {
    user: safeUser(existing.user),
    token: signToken(existing.user),
    refreshToken: replacementRawToken,
  }
}

export async function logout(rawToken: string) {
  const tokenHash = hashRefreshToken(rawToken)
  await prisma.refreshSession.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  })
}
