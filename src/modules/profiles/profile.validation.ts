import { z } from 'zod';

const studentProfileSchema = z.object({
  faculty: z.string().trim().min(1).max(120).optional(),
  department: z.string().trim().min(1).max(120).optional(),
  level: z.union([z.literal(100), z.literal(200), z.literal(300), z.literal(400), z.literal(500)]).optional(),
  courses: z.array(z.string().trim().min(1).max(20)).max(100).optional()
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one profile field is required');

const tutorProfileSchema = z.object({
  display_name: z.string().trim().min(1).max(120).optional(),
  bio: z.string().trim().max(2000).optional(),
  bank_code: z.string().trim().min(1).max(20).optional(),
  account_number: z.string().trim().min(1).max(30).optional(),
  account_name: z.string().trim().min(1).max(120).optional()
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one profile field is required');

export function profileSchemaForRole(role: 'student' | 'tutor' | 'admin') {
  if (role === 'student') return studentProfileSchema;
  if (role === 'tutor') return tutorProfileSchema;
  return z.object({}).strict().refine(() => false, 'Admin profile updates are not defined');
}
