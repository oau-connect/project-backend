import jwt from 'jsonwebtoken';
import { Prisma, type UserRole } from '@prisma/client';
import request from 'supertest';
import { app } from '../src/app';
import { env } from '../src/common/config/env';
import { prisma } from '../src/common/database/prisma';
import { getTutorAnalytics } from '../src/modules/analytics/tutor-analytics.service';

jest.mock('../src/common/database/prisma', () => ({ prisma: { $queryRaw: jest.fn() } }));

const query = jest.mocked(prisma.$queryRaw);
const tutorId = '841d6dbc-419b-44ae-ab24-535c9416dad0';
const anotherTutor = 'df8e76d2-8ae4-46c9-a184-13007dcef162';
const empty = { activeStudents: 0, liveTutorials: 0, publishedPosts: 0, eligible: 0, checkedIn: 0 };

function token(role: UserRole) {
  return jwt.sign({ sub: tutorId, role }, env.JWT_SECRET);
}

function statement(index: number) {
  return query.mock.calls[index]![0] as Prisma.Sql;
}

describe('tutor dashboard analytics', () => {
  test('rejects unauthenticated requests and all non-tutor roles before querying', async () => {
    const url = '/api/v1/tutor/analytics';
    await request(app).get(url).expect(401);
    await request(app).get(url).set('Authorization', `Bearer ${token('student')}`).expect(403);
    await request(app).get(url).set('Authorization', `Bearer ${token('admin')}`).expect(403);
    expect(query).not.toHaveBeenCalled();
  });

  test('uses the authenticated owner only and returns non-cacheable empty analytics', async () => {
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([empty]);
    const result = await request(app).get(`/api/v1/tutor/analytics?tutorId=${anotherTutor}`)
      .set('Authorization', `Bearer ${token('tutor')}`).expect(200);
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(result.body.data.metrics).toMatchObject({
      publishedPosts: 0, liveTutorials: 0, activeStudents: 0,
      attendance: { checkedIn: 0, eligible: 0, ratePercent: null },
    });
    expect(result.body.data.revenue.week.totalKobo).toBe(0);
    expect(result.body.data.revenue.month.buckets).toHaveLength(6);
    expect(result.body.data.revenue.term.status).toBe('unavailable');
    for (const index of [0, 1]) {
      expect(statement(index).values).toContain(tutorId);
      expect(statement(index).values).not.toContain(anotherTutor);
    }
  });

  test('returns an error, not fabricated zero totals, when an aggregation fails', async () => {
    query.mockRejectedValueOnce(new Error('Synthetic unavailable database')).mockResolvedValueOnce([empty]);
    const result = await request(app).get('/api/v1/tutor/analytics')
      .set('Authorization', `Bearer ${token('tutor')}`).expect(500);
    expect(result.body.success).toBe(false);
    expect(result.body).not.toHaveProperty('data');
  });

  test('uses Lagos midnight and Monday boundaries, including a week that crosses months', async () => {
    query.mockResolvedValueOnce([
      { date: '2026-07-01', amountKobo: 100n },
      { date: '2026-11-30', amountKobo: 999n },
      { date: '2026-12-01', amountKobo: 45005n },
    ]).mockResolvedValueOnce([{ ...empty, activeStudents: 2, liveTutorials: 1, publishedPosts: 3, eligible: 3, checkedIn: 2 }]);
    const result = await getTutorAnalytics(tutorId, new Date('2026-11-30T23:00:00Z'));
    expect(statement(0).values).toContainEqual(new Date('2026-06-30T23:00:00Z'));
    expect(statement(1).values).toEqual(expect.arrayContaining([new Date('2026-11-30T23:00:00Z'), '00:00', 2]));
    expect(result.revenue.week.currentDate).toBe('2026-12-01');
    expect(result.revenue.week.buckets.map((bucket) => bucket.date)).toEqual([
      '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06',
    ]);
    expect(result.revenue.week.totalKobo).toBe(46004);
    expect(result.revenue.month.totalKobo).toBe(45005);
    expect(result.revenue.month.buckets[0]).toEqual({ date: '2026-07-01', amountKobo: 100 });
    expect(result.metrics).toMatchObject({
      activeStudents: 2, liveTutorials: 1, publishedPosts: 3,
      attendance: { date: '2026-12-01', eligible: 3, checkedIn: 2, ratePercent: 67 },
    });
  });

  test('keeps zero attendance distinct from unknown, and does not derive it from payment status', async () => {
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...empty, eligible: 1 }]);
    const result = await getTutorAnalytics(tutorId, new Date('2026-01-01T12:00:00Z'));
    expect(result.metrics.attendance.ratePercent).toBe(0);
    expect(result.revenue.week.buckets[0]?.date).toBe('2025-12-29');
    const sql = statement(1).text;
    expect(sql).toMatch(/COUNT\(DISTINCT student_id\)/);
    expect(sql).toMatch(/e\.status = 'active' AND e\.paid_until >/);
    expect(sql).not.toMatch(/payments/); // Active free enrolments use the same roster.
    expect(sql).toMatch(/schedule_slots/);
    expect(sql).toMatch(/WHERE status = 'published'/);
    expect(sql).toMatch(/news_posts WHERE author_id/);
  });

  test('aggregates only successful, live-verified payment rows, with duplicate events used only as evidence', async () => {
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([empty]);
    await getTutorAnalytics(tutorId);
    const sql = statement(0).text;
    expect(sql).toMatch(/SUM\(p\.amount_kobo\)/);
    expect(sql).toMatch(/p\.status = 'successful'/);
    expect(sql).toMatch(/p\.confirmed_at >=/);
    expect(sql).toMatch(/EXISTS\s*\(\s*SELECT 1 FROM payment_events/);
    expect(sql).toContain("'domain', 'live', 'status', 'successful'");
    expect(sql).toContain("event.source IN ('verify', 'recheck')");
  });
});
