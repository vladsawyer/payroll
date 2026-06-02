import { describe, expect, test } from 'bun:test';
import { envSchema } from './env';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  BETTER_AUTH_URL: 'http://localhost:8000',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
};

describe('EMAIL_FROM (G-16)', () => {
  test('absent → fake placeholder default (always resolvable, never optional)', () => {
    const parsed = envSchema.parse({ ...base });
    expect(parsed.EMAIL_FROM).toBe('noreply@example.invalid');
  });

  test('empty string is NOT a valid override (min(1))', () => {
    const res = envSchema.safeParse({ ...base, EMAIL_FROM: '' });
    expect(res.success).toBe(false);
  });

  test('a real value is taken as-is', () => {
    const parsed = envSchema.parse({ ...base, EMAIL_FROM: 'billing@acme.example' });
    expect(parsed.EMAIL_FROM).toBe('billing@acme.example');
  });
});
