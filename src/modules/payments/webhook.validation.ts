import { z } from 'zod';

export const novacWebhookSchema = z.object({
  notify: z.literal('transaction'),
  notifyType: z.enum(['successful', 'failed', 'reversed', 'abandoned']),
  data: z.object({ transactionReference: z.string().min(16).max(50) }).passthrough(),
}).passthrough();

export const mockPaymentSchema = z.object({
  reference: z.string().min(16).max(50),
  status: z.enum(['pending', 'successful', 'failed', 'abandoned']),
});
