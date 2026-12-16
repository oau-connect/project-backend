import { z } from 'zod';

export const checkinSchema = z.object({
  code: z.string().min(1).max(256),
  tutorialId: z.string().uuid(),
}).strict();

export const manualCheckinSchema = z.object({
  studentCode: z.string().min(1).max(64).optional(),
  studentId: z.string().uuid().optional(),
  tutorialId: z.string().uuid(),
}).strict().refine((value) => Boolean(value.studentCode) !== Boolean(value.studentId), {
  message: 'Provide exactly one of studentCode or studentId',
});

export const tutorialParticipantsParamsSchema = z.object({
  tutorialId: z.string().uuid(),
});
