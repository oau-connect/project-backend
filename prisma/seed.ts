import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { PrismaClient, TutorialStatus, NewsScope, UserRole } from '@prisma/client';

const prisma = new PrismaClient();

type SeedData = {
  tutors: Array<{ id: string; email: string; password: string; full_name: string; phone?: string; matriculation_number?: string; display_name?: string; bio?: string }>;
  students: Array<{ id: string; email: string; password: string; full_name: string; phone?: string; matriculation_number?: string; student_code: string; faculty?: string; department?: string; level?: number; courses?: string[] }>;
  tutorials: Array<{ id: string; tutor_email: string; title: string; description: string; course_code?: string; price_kobo: number; billing_period_days: number; capacity?: number | null; status?: 'draft' | 'published' | 'closed'; schedule_slots?: Array<{ day_of_week: number; start_time: string; end_time: string; location: string }> }>;
  news_posts: Array<{ id: string; author_email: string; title: string; body: string; scope: 'general' | 'faculty' | 'department' | 'course'; faculty?: string; department?: string; course_code?: string; levels?: number[] }>;
};

async function main() {
  const dataPath = path.resolve(process.env.SEED_DATA_FILE ?? 'prisma/seed-data/demo.json');
  const data = JSON.parse(await readFile(dataPath, 'utf8')) as SeedData;
  const userIds = new Map<string, string>();

  for (const tutor of data.tutors) {
    const passwordHash = await bcrypt.hash(tutor.password, 12);
    const matriculationNumber = tutor.matriculation_number?.trim().toUpperCase().replace(/[\s-]+/g, '') || undefined;
    const user = await prisma.user.upsert({
      where: { email: tutor.email },
      update: { fullName: tutor.full_name, phone: tutor.phone, passwordHash, role: UserRole.tutor, ...(matriculationNumber ? { matriculationNumber } : {}) },
      create: { id: tutor.id, email: tutor.email, passwordHash, fullName: tutor.full_name, phone: tutor.phone, role: UserRole.tutor, ...(matriculationNumber ? { matriculationNumber } : {}) },
    });
    userIds.set(tutor.email, user.id);
    await prisma.tutorProfile.upsert({
      where: { userId: user.id },
      update: { displayName: tutor.display_name, bio: tutor.bio },
      create: { userId: user.id, displayName: tutor.display_name, bio: tutor.bio },
    });
  }

  for (const student of data.students) {
    const passwordHash = await bcrypt.hash(student.password, 12);
    const matriculationNumber = student.matriculation_number?.trim().toUpperCase().replace(/[\s-]+/g, '') || undefined;
    const user = await prisma.user.upsert({
      where: { email: student.email },
      update: { fullName: student.full_name, phone: student.phone, passwordHash, studentCode: student.student_code, role: UserRole.student, ...(matriculationNumber ? { matriculationNumber } : {}) },
      create: { id: student.id, email: student.email, passwordHash, fullName: student.full_name, phone: student.phone, studentCode: student.student_code, role: UserRole.student, ...(matriculationNumber ? { matriculationNumber } : {}) },
    });
    userIds.set(student.email, user.id);
    await prisma.studentProfile.upsert({
      where: { userId: user.id },
      update: { faculty: student.faculty, department: student.department, level: student.level, courses: student.courses ?? [] },
      create: { userId: user.id, faculty: student.faculty, department: student.department, level: student.level, courses: student.courses ?? [] },
    });
  }

  for (const tutorial of data.tutorials) {
    const tutorId = userIds.get(tutorial.tutor_email);
    if (!tutorId) throw new Error(`Unknown tutor email in seed tutorial: ${tutorial.tutor_email}`);
    await prisma.tutorial.upsert({
      where: { id: tutorial.id },
      update: {
        tutorId, title: tutorial.title, description: tutorial.description, courseCode: tutorial.course_code,
        priceKobo: tutorial.price_kobo, billingPeriodDays: tutorial.billing_period_days,
        capacity: tutorial.capacity, status: tutorial.status ?? 'draft',
      },
      create: {
        id: tutorial.id, tutorId, title: tutorial.title, description: tutorial.description,
        courseCode: tutorial.course_code, priceKobo: tutorial.price_kobo,
        billingPeriodDays: tutorial.billing_period_days, capacity: tutorial.capacity,
        status: (tutorial.status ?? 'draft') as TutorialStatus,
      },
    });
    await prisma.scheduleSlot.deleteMany({ where: { tutorialId: tutorial.id } });
    if (tutorial.schedule_slots?.length) {
      await prisma.scheduleSlot.createMany({
        data: tutorial.schedule_slots.map((slot) => ({ tutorialId: tutorial.id, dayOfWeek: slot.day_of_week, startTime: slot.start_time, endTime: slot.end_time, location: slot.location })),
      });
    }
  }

  for (const post of data.news_posts) {
    const authorId = userIds.get(post.author_email);
    if (!authorId) throw new Error(`Unknown author email in seed news post: ${post.author_email}`);
    await prisma.newsPost.upsert({
      where: { id: post.id },
      update: { authorId, title: post.title, body: post.body, scope: post.scope as NewsScope, faculty: post.faculty, department: post.department, courseCode: post.course_code, levels: post.levels ?? [] },
      create: { id: post.id, authorId, title: post.title, body: post.body, scope: post.scope as NewsScope, faculty: post.faculty, department: post.department, courseCode: post.course_code, levels: post.levels ?? [] },
    });
  }

  console.info(`Seeded OAU Connect demo data from ${dataPath}`);
}

main().catch((error: unknown) => {
  console.error('Seed failed:', error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
