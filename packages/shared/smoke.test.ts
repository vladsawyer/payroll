import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { userSchema } from './index';

describe('test runner wiring (payroll-huj)', () => {
  test('bun test runs in packages/shared', () => {
    expect(1 + 1).toBe(2);
  });

  test('zod is importable inside a test', () => {
    const s = z.string();
    expect(s.parse('ok')).toBe('ok');
  });

  test('@payrollinc/shared barrel exports resolve inside a test', () => {
    // Imported via the local barrel (./index); guards workspace/path resolution.
    const parsed = userSchema.parse({
      id: 'u1',
      name: 'Ada',
      email: 'ada@example.com',
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(parsed.email).toBe('ada@example.com');
  });
});
