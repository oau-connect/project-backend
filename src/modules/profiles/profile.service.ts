import { prisma } from '../../common/database/prisma';
import { AppError } from '../../common/errors/app-error';
import type { UserRole } from '@prisma/client';

export async function getMe(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true, email: true, fullName: true, phone: true, role: true,
      studentCode: true, createdAt: true, studentProfile: true, tutorProfile: true
    }
  });
  if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User account was not found');
  return user;
}

export async function updateProfile(userId: string, role: UserRole, input: Record<string, unknown>) {
  if (role === 'student') {
    return prisma.studentProfile.update({ where: { userId }, data: {
      faculty: input.faculty as string | undefined,
      department: input.department as string | undefined,
      level: input.level as number | undefined,
      courses: input.courses as string[] | undefined
    } });
  }
  if (role === 'tutor') {
    return prisma.tutorProfile.update({ where: { userId }, data: {
      displayName: input.display_name as string | undefined,
      bio: input.bio as string | undefined,
      bankCode: input.bank_code as string | undefined,
      accountNumber: input.account_number as string | undefined,
      accountName: input.account_name as string | undefined
    } });
  }
  throw new AppError(403, 'FORBIDDEN', 'Admin profile updates are not defined');
}
