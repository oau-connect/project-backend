import { z } from 'zod';

export const signupSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
  full_name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(1).max(30).optional(),
  matriculation_number: z.string().trim().min(1).max(30).optional(),
  role: z.enum(['student', 'tutor'])
}).strict().superRefine((value, context) => {
  if (value.role === 'student' && !value.matriculation_number) {
    context.addIssue({
      code: 'custom',
      path: ['matriculation_number'],
      message: 'Matriculation number is required for students',
    })
  }
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(128)
}).strict();
