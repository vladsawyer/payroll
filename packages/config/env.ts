import { z } from 'zod';

export const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  BETTER_AUTH_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(1),
  // Optional: only needed if you enable transactional emails (password reset / email verification).
  // An empty string (e.g. an unset RESEND_API_KEY= in Docker/CI) is treated as "not configured".
  RESEND_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  // The `from:` address on every transactional email (G-16). ALWAYS resolvable
  // (default below) so call sites never branch; the default is a deliberately
  // fake placeholder, so production MUST override it. Unlike RESEND_API_KEY, an
  // empty string is NOT a valid override (min(1)) — it must be a real address.
  EMAIL_FROM: z.string().min(1).default('noreply@example.invalid'),
  // In-process background worker switch (payroll-e9r / G-15..G-17). Default ON;
  // tests/CI set WORKER_ENABLED=false so the 06:00-MSK CBR timer + sweep + email
  // poll never fire during the test suite. Accepts 'false'/'0' as disabled.
  WORKER_ENABLED: z
    .preprocess((v) => (v === undefined ? undefined : v !== 'false' && v !== '0'), z.boolean())
    .default(true),
  // Optional Sentry DSN. When unset, the logError shim falls back to
  // console.error (no @sentry/bun hard-require). An empty string → undefined.
  SENTRY_DSN: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
});

export const env = envSchema.parse(process.env);
