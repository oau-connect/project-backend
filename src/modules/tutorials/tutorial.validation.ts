import { z } from 'zod';

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must use HH:MM 24-hour format');

export const scheduleSlotSchema = z.object({
  day_of_week: z.number().int().min(0).max(6),
  start_time: timeSchema,
  end_time: timeSchema,
  location: z.string().trim().min(1).max(500),
}).strict().superRefine((slot, context) => {
  if (slot.start_time >= slot.end_time) {
    context.addIssue({ code: 'custom', path: ['end_time'], message: 'End time must be later than start time' });
  }
});

const slotsSchema = z.array(scheduleSlotSchema).superRefine((slots, context) => {
  for (let i = 0; i < slots.length; i += 1) {
    for (let j = i + 1; j < slots.length; j += 1) {
      const first = slots[i];
      const second = slots[j];
      if (first && second && first.day_of_week === second.day_of_week &&
        first.start_time < second.end_time && second.start_time < first.end_time) {
        context.addIssue({
          code: 'custom', path: [j],
          message: `Schedule slots ${i + 1} and ${j + 1} overlap on the same day`,
        });
      }
    }
  }
});

export const createTutorialSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1),
  course_code: z.string().trim().min(1).max(30).optional(),
  price_kobo: z.number().int().min(0),
  billing_period_days: z.number().int().positive(),
  capacity: z.number().int().positive().nullable().optional(),
  schedule_slots: slotsSchema,
}).strict();

export const updateTutorialSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().min(1).optional(),
  course_code: z.string().trim().min(1).max(30).nullable().optional(),
  price_kobo: z.number().int().min(0).optional(),
  billing_period_days: z.number().int().positive().optional(),
  capacity: z.number().int().positive().nullable().optional(),
  schedule_slots: slotsSchema.optional(),
}).strict().refine((input) => Object.keys(input).length > 0, 'At least one field must be provided');

export const tutorialListQuerySchema = z.object({
  search: z.string().trim().optional(),
  courseCode: z.string().trim().optional(),
  dayOfWeek: z.coerce.number().int().min(0).max(6).optional(),
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
}).strict().refine((query) => query.minPrice === undefined || query.maxPrice === undefined || query.minPrice <= query.maxPrice, {
  message: 'minPrice cannot be greater than maxPrice', path: ['minPrice'],
});

export const publicTutorParamsSchema = z.object({ id: z.string().uuid() }).strict();

export type CreateTutorialInput = z.infer<typeof createTutorialSchema>;
export type UpdateTutorialInput = z.infer<typeof updateTutorialSchema>;
export type TutorialListQuery = z.infer<typeof tutorialListQuerySchema>;
