import 'dotenv/config';
import { z } from 'zod';
import { paymentSafetyIssues } from './payment-safety';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must contain at least 32 characters'),
  JWT_EXPIRES_IN: z.literal('15m').default('15m'),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().positive().max(90).default(30),
  ID_SIGNING_SECRET: z.string().min(32, 'ID_SIGNING_SECRET must contain at least 32 characters'),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
  NOVAC_MOCK: z.string().default('true').transform((value) => value.toLowerCase() === 'true'),
  NOVAC_PUBLIC_KEY: z.string().optional(),
  NOVAC_SECRET_KEY: z.string().optional(),
  NOVAC_WEBHOOK_IPS: z.string().default('18.233.137.110'),
  SPLIT_ENABLED: z.string().default('false').transform((value) => value.toLowerCase() === 'true'),
  PLATFORM_FEE_PERCENT: z.coerce.number().min(0).max(100).default(10),
  PLATFORM_FEE_APPROVED: z.string().default('false').transform((value) => value.toLowerCase() === 'true'),
}).superRefine((config, context) => {
  const issues = paymentSafetyIssues(config);
  for (const message of issues) {
    context.addIssue({ code: 'custom', message });
  }
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`Invalid environment configuration: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
}

export const env = parsed.data;
