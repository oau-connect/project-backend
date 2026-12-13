import { NewsScope, Prisma, UserRole } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { AppError } from '../../common/errors/app-error';
import type { CreateNewsInput, NewsFeedQuery } from './news.validation';

export async function createNewsPost(authorId: string, role: UserRole, input: CreateNewsInput) {
  if (role !== UserRole.tutor && role !== UserRole.admin) {
    throw new AppError(403, 'FORBIDDEN', 'Only tutors and admins can create news posts');
  }

  return prisma.newsPost.create({
    data: {
      author: { connect: { id: authorId } },
      title: input.title,
      body: input.body,
      scope: input.scope as NewsScope,
      faculty: input.faculty,
      department: input.department,
      courseCode: input.course_code,
      levels: input.levels,
    },
    include: { author: { select: { id: true, fullName: true, role: true } } },
  });
}

export function buildNewsTargetWhere(student: { faculty: string | null; department: string | null; level: number | null; courses: string[] }): Prisma.NewsPostWhereInput {
  const scopeMatches: Prisma.NewsPostWhereInput[] = [{ scope: NewsScope.general }];
  if (student.faculty) scopeMatches.push({ scope: NewsScope.faculty, faculty: student.faculty });
  if (student.department) scopeMatches.push({ scope: NewsScope.department, department: student.department });
  if (student.courses.length > 0) scopeMatches.push({ scope: NewsScope.course, courseCode: { in: student.courses } });

  return {
    AND: [
      { OR: scopeMatches },
      {
        OR: [
          { levels: { isEmpty: true } },
          ...(student.level === null ? [] : [{ levels: { has: student.level } }]),
        ],
      },
    ],
  };
}

export async function getTargetedNewsFeed(studentId: string, query: NewsFeedQuery) {
  const student = await prisma.studentProfile.findUnique({
    where: { userId: studentId },
    select: { faculty: true, department: true, level: true, courses: true },
  });
  if (!student) throw new AppError(404, 'STUDENT_PROFILE_NOT_FOUND', 'Student profile was not found');
  const where = buildNewsTargetWhere(student);

  const [items, total] = await prisma.$transaction([
    prisma.newsPost.findMany({
      where,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      orderBy: { createdAt: 'desc' },
      include: { author: { select: { id: true, fullName: true, role: true } } },
    }),
    prisma.newsPost.count({ where }),
  ]);

  return { items, page: query.page, limit: query.limit, total };
}
