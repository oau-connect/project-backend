import { NewsScope, UserRole } from '@prisma/client';
jest.mock('../src/common/database/prisma', () => ({
  prisma: { newsPost: { create: jest.fn(), findMany: jest.fn(), count: jest.fn() }, studentProfile: { findUnique: jest.fn() }, $transaction: jest.fn() },
}));
import { buildNewsTargetWhere, createNewsPost } from '../src/modules/news/news.service';
import { createNewsSchema } from '../src/modules/news/news.validation';
import { prisma } from '../src/common/database/prisma';

const db = prisma as unknown as { newsPost: { create: jest.Mock } };

describe('Stage 3 news targeting rules', () => {
  const profile = {
    faculty: 'Technology',
    department: 'Computer Science and Engineering',
    level: 100,
    courses: ['CPE101', 'MTH101'],
  };

  it.each([
    [NewsScope.general, { scope: NewsScope.general }],
    [NewsScope.faculty, { scope: NewsScope.faculty, faculty: 'Technology' }],
    [NewsScope.department, { scope: NewsScope.department, department: 'Computer Science and Engineering' }],
    [NewsScope.course, { scope: NewsScope.course, courseCode: { in: ['CPE101', 'MTH101'] } }],
  ])('includes the matching %s scope branch', (_scope, expected) => {
    const where = buildNewsTargetWhere(profile);
    expect(where.AND).toEqual(expect.arrayContaining([
      { OR: expect.arrayContaining([expected]) },
    ]));
  });

  it.each(
    [NewsScope.general, NewsScope.faculty, NewsScope.department, NewsScope.course].flatMap((scope) =>
      [100, 200, 300, 400, 500].map((level) => [scope, level] as const)),
  )('combines %s scope with level %i targeting', (scope, level) => {
    const where = buildNewsTargetWhere({ ...profile, level });
    const scopeOr = (where.AND as Array<{ OR?: unknown[] }>)[0]?.OR ?? [];
    const levelOr = (where.AND as Array<{ OR?: unknown[] }>)[1]?.OR ?? [];
    expect(scopeOr).toContainEqual(
      scope === NewsScope.general ? { scope } :
      scope === NewsScope.faculty ? { scope, faculty: profile.faculty } :
      scope === NewsScope.department ? { scope, department: profile.department } :
      { scope, courseCode: { in: profile.courses } },
    );
    expect(levelOr).toContainEqual({ levels: { has: level } });
    expect(where.AND).toHaveLength(2);
  });

  it.each([100, 200, 300, 400, 500])('matches a post explicitly targeted to level %i', (level) => {
    const where = buildNewsTargetWhere({ ...profile, level });
    expect(where.AND).toEqual(expect.arrayContaining([
      { OR: [{ levels: { isEmpty: true } }, { levels: { has: level } }] },
    ]));
  });

  it('allows a post with an empty levels list for every student level', () => {
    const where = buildNewsTargetWhere({ ...profile, level: 100 });
    expect(where.AND).toEqual(expect.arrayContaining([
      { OR: [{ levels: { isEmpty: true } }, { levels: { has: 100 } }] },
    ]));
  });

  it('does not include a 500-level post in a 100-level student query', () => {
    const where = buildNewsTargetWhere({ ...profile, level: 100 });
    const levelCondition = (where.AND as Array<{ OR?: unknown[] }>)[1];
    expect(levelCondition?.OR).not.toContainEqual({ levels: { has: 500 } });
    expect(levelCondition?.OR).toContainEqual({ levels: { has: 100 } });
  });

  it('requires both scope and level conditions (AND)', () => {
    const where = buildNewsTargetWhere(profile);
    expect(where.AND).toHaveLength(2);
    const clauses = where.AND as Array<Record<string, unknown>>;
    expect(clauses[0]).toHaveProperty('OR');
    expect(clauses[1]).toHaveProperty('OR');
  });

  it('omits unavailable profile dimensions instead of matching them accidentally', () => {
    const where = buildNewsTargetWhere({ faculty: null, department: null, level: null, courses: [] });
    expect(where.AND).toEqual([
      { OR: [{ scope: NewsScope.general }] },
      { OR: [{ levels: { isEmpty: true } }] },
    ]);
  });
});

describe('Stage 3 news creation', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    [{ title: 'General', body: 'Body', scope: 'general' }, true],
    [{ title: 'Faculty', body: 'Body', scope: 'faculty', faculty: 'Technology' }, true],
    [{ title: 'Department', body: 'Body', scope: 'department', department: 'CSE' }, true],
    [{ title: 'Course', body: 'Body', scope: 'course', course_code: 'CPE101' }, true],
    [{ title: 'Missing faculty', body: 'Body', scope: 'faculty' }, false],
    [{ title: 'Missing department', body: 'Body', scope: 'department' }, false],
    [{ title: 'Missing course', body: 'Body', scope: 'course' }, false],
    [{ title: 'Bad level', body: 'Body', scope: 'general', levels: [600] }, false],
  ])('validates scope-specific fields and levels: %j', (input, valid) => {
    expect(createNewsSchema.safeParse(input).success).toBe(valid);
  });

  it('rejects student authors', async () => {
    await expect(createNewsPost('student-id', UserRole.student, {
      title: 'Test', body: 'Body', scope: 'general', levels: [],
    })).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
    expect(db.newsPost.create).not.toHaveBeenCalled();
  });
});
