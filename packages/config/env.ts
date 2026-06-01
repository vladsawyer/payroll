import { z } from 'zod';

export const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  BETTER_AUTH_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(1),
  // Optional: only needed if you enable transactional emails (password reset / email verification).
  // An empty string (e.g. an unset RESEND_API_KEY= in Docker/CI) is treated as "not configured".
  RESEND_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
});

export const env = envSchema.parse(process.env);
