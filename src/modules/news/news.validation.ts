import { z } from 'zod';

const levelSchema = z.number().int().refine((level) => [100, 200, 300, 400, 500].includes(level), {
  message: 'Level must be one of 100, 200, 300, 400 or 500',
});

export const createNewsSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1),
  scope: z.enum(['general', 'faculty', 'department', 'course']),
  faculty: z.string().trim().min(1).max(120).optional(),
  department: z.string().trim().min(1).max(120).optional(),
  course_code: z.string().trim().min(1).max(30).optional(),
  levels: z.array(levelSchema).default([]),
}).strict().superRefine((post, context) => {
  if (post.scope === 'faculty' && !post.faculty) {
    context.addIssue({ code: 'custom', path: ['faculty'], message: 'Faculty is required for faculty-scoped news' });
  }
  if (post.scope === 'department' && !post.department) {
    context.addIssue({ code: 'custom', path: ['department'], message: 'Department is required for department-scoped news' });
  }
  if (post.scope === 'course' && !post.course_code) {
    context.addIssue({ code: 'custom', path: ['course_code'], message: 'Course code is required for course-scoped news' });
  }
});

export const newsFeedQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
}).strict();

export type CreateNewsInput = z.infer<typeof createNewsSchema>;
export type NewsFeedQuery = z.infer<typeof newsFeedQuerySchema>;
