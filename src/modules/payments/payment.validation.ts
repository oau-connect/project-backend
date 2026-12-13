import { z } from 'zod';
export const paymentReferenceSchema = z.object({ reference: z.string().min(16).max(50) });
