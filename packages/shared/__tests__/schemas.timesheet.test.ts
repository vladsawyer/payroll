import { describe, expect, test } from 'bun:test';
import {
  daysMapSchema,
  syncMonthQuerySchema,
  syncToPaymentsResponseSchema,
  timesheetMonthQuerySchema,
  timesheetUpsertSchema,
} from '../schemas';

/**
 * payroll-cd8 / payroll-nat TDD — timesheet + sync shared Zod contracts.
 * daysMapSchema is the single source of truth for the JSONB `{"1":8,...}` shape
 * (step 0.5, 0..24, key "1".."31"). The sync response schema is the contract
 * the web client renders.
 */

describe('daysMapSchema', () => {
  test('A1: accepts a valid map (keys 1..31, step 0.5, 0..24)', () => {
    expect(daysMapSchema.safeParse({ '1': 8, '3': 4.5, '15': 0 }).success).toBe(true);
  });

  test('A2: accepts empty {} (DEFAULT)', () => {
    expect(daysMapSchema.safeParse({}).success).toBe(true);
  });

  test('A3: rejects non-0.5 step', () => {
    expect(daysMapSchema.safeParse({ '1': 7.3 }).success).toBe(false);
  });

  test('A4: rejects > 24', () => {
    expect(daysMapSchema.safeParse({ '1': 25 }).success).toBe(false);
  });

  test('A5: rejects negative', () => {
    expect(daysMapSchema.safeParse({ '1': -1 }).success).toBe(false);
  });

  test('A6: rejects bad day key (0, 32, foo)', () => {
    expect(daysMapSchema.safeParse({ '0': 8 }).success).toBe(false);
    expect(daysMapSchema.safeParse({ '32': 8 }).success).toBe(false);
    expect(daysMapSchema.safeParse({ foo: 8 }).success).toBe(false);
  });

  test('A6b: accepts 24 and 0.5 boundary values', () => {
    expect(daysMapSchema.safeParse({ '1': 24, '2': 0.5 }).success).toBe(true);
  });
});

describe('timesheetUpsertSchema', () => {
  test('A7: parses { days }; rejects unknown top-level keys (strict)', () => {
    expect(timesheetUpsertSchema.safeParse({ days: { '1': 8 } }).success).toBe(true);
    expect(timesheetUpsertSchema.safeParse({ days: { '1': 8 }, version: 2 }).success).toBe(false);
  });
});

describe('timesheetMonthQuerySchema', () => {
  test('A8: "2026-06" OK; "2026-6", "foo" rejected', () => {
    expect(timesheetMonthQuerySchema.safeParse({ month: '2026-06' }).success).toBe(true);
    expect(timesheetMonthQuerySchema.safeParse({ month: '2026-6' }).success).toBe(false);
    expect(timesheetMonthQuerySchema.safeParse({ month: 'foo' }).success).toBe(false);
    expect(timesheetMonthQuerySchema.safeParse({}).success).toBe(false);
  });
});

describe('syncToPaymentsResponseSchema', () => {
  test('A9: parses a result with empty errors', () => {
    const r = { created: 2, updated: 1, skipped: 0, errors: [] };
    expect(syncToPaymentsResponseSchema.safeParse(r).success).toBe(true);
  });

  test('A10: parses errors with { teamMemberId, devId, reason }', () => {
    const r = {
      created: 1,
      updated: 0,
      skipped: 0,
      errors: [{ teamMemberId: 'm1', devId: 'd1', reason: 'no role' }],
    };
    expect(syncToPaymentsResponseSchema.safeParse(r).success).toBe(true);
  });
});

describe('syncMonthQuerySchema', () => {
  test('A11: "2026-06" OK; "2026-6" rejected', () => {
    expect(syncMonthQuerySchema.safeParse({ month: '2026-06' }).success).toBe(true);
    expect(syncMonthQuerySchema.safeParse({ month: '2026-6' }).success).toBe(false);
  });
});
