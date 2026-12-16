import { Prisma } from '@prisma/client';
import { prisma } from '../../common/database/prisma';
import { getLagosDayWindow } from '../checkin/checkin.service';

type DailyRevenue = { date: string; amountKobo: bigint };
type Totals = { activeStudents: number; liveTutorials: number; publishedPosts: number;
  eligible: number; checkedIn: number };

const localTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

// UTC here is only a container for Lagos calendar labels, not a query boundary.
function calendarFor(today: string) {
  const date = new Date(today + 'T00:00:00Z');
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const monday = date.getUTCDate() - (date.getUTCDay() + 6) % 7;
  return {
    week: Array.from({ length: 7 }, (_, i) => dateKey(new Date(Date.UTC(year, month, monday + i)))),
    month: Array.from({ length: 6 }, (_, i) => dateKey(new Date(Date.UTC(year, month - 5 + i, 1)))),
    weekday: date.getUTCDay(),
  };
}

export async function getTutorAnalytics(tutorId: string, now = new Date()) {
  const day = getLagosDayWindow(now);
  const calendar = calendarFor(day.date);
  const firstDate = [calendar.week[0]!, calendar.month[0]!].sort()[0]!;
  const from = getLagosDayWindow(new Date(firstDate + 'T00:00:00Z')).start;
  const clock = localTime.format(now);

  const [dailyRevenue, [totals]] = await Promise.all([
    // Count payment rows, not events. The unique reference and EXISTS keep
    // duplicate verification/webhook deliveries from inflating the sum.
    prisma.$queryRaw<DailyRevenue[]>(Prisma.sql`
      SELECT to_char(p.confirmed_at AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD') AS date,
             SUM(p.amount_kobo) AS "amountKobo"
      FROM payments p
      JOIN enrolments e ON e.id = p.enrolment_id
      JOIN tutorials t ON t.id = e.tutorial_id
      WHERE t.tutor_id = ${tutorId}::uuid
        AND p.status = 'successful' AND p.currency = 'NGN' AND p.amount_kobo > 0
        AND p.confirmed_at >= ${from} AND p.confirmed_at <= ${now}
        AND EXISTS (
          SELECT 1 FROM payment_events event
          WHERE event.payment_id = p.id AND event.reference = p.reference
            AND event.source IN ('verify', 'recheck')
            AND event.raw_payload -> 'data' @> jsonb_build_object(
              'domain', 'live', 'status', 'successful', 'transactionReference', p.reference,
              'currency', p.currency, 'amount', p.amount_kobo::numeric / 100
            )
        )
      GROUP BY 1
    `),
    prisma.$queryRaw<Totals[]>(Prisma.sql`
      WITH owned_tutorials AS (
        SELECT id, status FROM tutorials WHERE tutor_id = ${tutorId}::uuid
      ), active_roster AS (
        SELECT e.id, e.student_id, e.tutorial_id, t.status
        FROM enrolments e JOIN owned_tutorials t ON t.id = e.tutorial_id
        WHERE e.status = 'active' AND e.paid_until > ${now}
      ), live_roster AS (
        SELECT r.id, r.tutorial_id, r.student_id
        FROM active_roster r
        WHERE r.status = 'published' AND EXISTS (
          SELECT 1 FROM schedule_slots s WHERE s.tutorial_id = r.tutorial_id
            AND s.day_of_week = ${calendar.weekday}
            AND s.start_time <= ${clock} AND s.end_time > ${clock}
        )
      )
      SELECT
        (SELECT COUNT(DISTINCT student_id)::int FROM active_roster) AS "activeStudents",
        (SELECT COUNT(*)::int FROM owned_tutorials WHERE status = 'published') AS "liveTutorials",
        (SELECT COUNT(*)::int FROM news_posts WHERE author_id = ${tutorId}::uuid) AS "publishedPosts",
        COUNT(*)::int AS eligible,
        COUNT(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM attendance a WHERE a.enrolment_id = r.id
            AND a.tutorial_id = r.tutorial_id AND a.student_id = r.student_id
            AND a.created_at >= ${day.start} AND a.created_at <= ${now}
        ))::int AS "checkedIn"
      FROM live_roster r
    `),
  ]);

  const dates = new Map<string, number>();
  const months = new Map<string, number>();
  for (const { date, amountKobo } of dailyRevenue) {
    const amount = Number(amountKobo);
    dates.set(date, amount);
    const month = date.slice(0, 7) + '-01';
    months.set(month, (months.get(month) ?? 0) + amount);
  }
  const weekBuckets = calendar.week.map((date) => ({ date, amountKobo: dates.get(date) ?? 0 }));
  const monthBuckets = calendar.month.map((date) => ({ date, amountKobo: months.get(date) ?? 0 }));

  // A mutable schedule/roster cannot tell us who was expected at a past class.
  // Report live progress only: one check-in per eligible enrolment per Lagos day.
  const { activeStudents, liveTutorials, publishedPosts, eligible, checkedIn } = totals!;
  return {
    timeZone: 'Africa/Lagos',
    asOf: now.toISOString(),
    revenue: {
      currency: 'NGN',
      week: {
        currentDate: day.date,
        totalKobo: weekBuckets.reduce((sum, bucket) => sum + bucket.amountKobo, 0),
        buckets: weekBuckets,
      },
      month: {
        currentDate: day.date.slice(0, 7) + '-01',
        totalKobo: monthBuckets.at(-1)!.amountKobo,
        buckets: monthBuckets,
      },
      term: { status: 'unavailable', reason: 'ACADEMIC_CALENDAR_UNAVAILABLE' },
    },
    metrics: {
      activeStudents, liveTutorials, publishedPosts,
      attendance: {
        date: day.date, eligible, checkedIn,
        ratePercent: eligible ? Math.round(100 * checkedIn / eligible) : null,
      },
    },
  };
}
