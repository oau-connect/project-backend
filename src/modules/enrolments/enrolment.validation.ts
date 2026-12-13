import { z } from 'zod';

export const payoutAccountSchema = z.object({
  bank_code: z.string().trim().min(1).max(32),
  account_number: z.string().trim().regex(/^\d{10}$/, 'Account number must contain 10 digits'),
  account_name: z.string().trim().min(2).max(120),
}).strict();

export const enrolTutorialParamsSchema = z.object({ id: z.string().uuid() });
