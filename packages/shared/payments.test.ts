import { describe, expect, test } from 'bun:test';
import {
  deferSchema,
  entryGuardsSchema,
  monthEntriesQuerySchema,
  monthlyEntryCuratorPatchSchema,
  normalizeMonthToFirst,
  reserveLineSchema,
  reserveSchema,
  splitCreateSchema,
  splitsQuerySchema,
  splitUpdateSchema,
  statusChangeSchema,
} from './payments';

/**
 * payroll-b7w shared payments schemas (8uk / eg8 / 3xp / 2l5).
 * Pure tests — zod v3 (the shared package's zod).
 */

// ---- A. monthlyEntryCuratorPatchSchema (8uk #1, #2) ------------------------

describe('monthlyEntryCuratorPatchSchema — only the 3 curator-editable fields', () => {
  test('accepts { worked, adjustment, comment }; each optional', () => {
    expect(monthlyEntryCuratorPatchSchema.safeParse({}).success).toBe(true);
    expect(monthlyEntryCuratorPatchSchema.safeParse({ worked: '10.00' }).success).toBe(true);
    expect(monthlyEntryCuratorPatchSchema.safeParse({ adjustment: '5.0000' }).success).toBe(true);
    expect(monthlyEntryCuratorPatchSchema.safeParse({ comment: 'hi' }).success).toBe(true);
    expect(
      monthlyEntryCuratorPatchSchema.safeParse({
        worked: '10.00',
        adjustment: '5.0000',
        comment: 'note',
      }).success
    ).toBe(true);
  });

  test('comment is string | null', () => {
    expect(monthlyEntryCuratorPatchSchema.safeParse({ comment: null }).success).toBe(true);
  });

  test('worked / adjustment are string-decimals (money discipline)', () => {
    // numbers are rejected — the codec is string-decimal (INV-41 money discipline)
    expect(monthlyEntryCuratorPatchSchema.safeParse({ worked: 10 }).success).toBe(false);
    expect(monthlyEntryCuratorPatchSchema.safeParse({ adjustment: 5 }).success).toBe(false);
    expect(monthlyEntryCuratorPatchSchema.safeParse({ worked: 'abc' }).success).toBe(false);
  });

  test('REJECTS forbidden fields payment_status / deferred_to_month (strict)', () => {
    expect(monthlyEntryCuratorPatchSchema.safeParse({ payment_status: 'paid' }).success).toBe(
      false
    );
    expect(monthlyEntryCuratorPatchSchema.safeParse({ paymentStatus: 'paid' }).success).toBe(false);
    expect(monthlyEntryCuratorPatchSchema.safeParse({ deferred_to_month: '2026-07' }).success).toBe(
      false
    );
    expect(monthlyEntryCuratorPatchSchema.safeParse({ deferredToMonth: '2026-07' }).success).toBe(
      false
    );
  });
});

// ---- A. monthEntriesQuerySchema (8uk #3) ----------------------------------

describe('monthEntriesQuerySchema', () => {
  test('parses { month: "YYYY-MM" }', () => {
    expect(monthEntriesQuerySchema.safeParse({ month: '2026-06' }).success).toBe(true);
  });

  test('accepts range / end_month', () => {
    const r = monthEntriesQuerySchema.safeParse({
      month: '2026-06',
      range: true,
      end_month: '2026-08',
    });
    expect(r.success).toBe(true);
  });

  test('rejects malformed / missing month', () => {
    expect(monthEntriesQuerySchema.safeParse({ month: '2026-6' }).success).toBe(false);
    expect(monthEntriesQuerySchema.safeParse({ month: '2026' }).success).toBe(false);
    expect(monthEntriesQuerySchema.safeParse({ month: '2026-13' }).success).toBe(false);
    expect(monthEntriesQuerySchema.safeParse({}).success).toBe(false);
  });
});

// ---- A. month normalization (8uk #4, ED-008) ------------------------------

describe('normalizeMonthToFirst (ED-008, INV-27)', () => {
  test('YYYY-MM → YYYY-MM-01, never YYYY-MM-15', () => {
    expect(normalizeMonthToFirst('2026-06')).toBe('2026-06-01');
    expect(normalizeMonthToFirst('2026-12')).toBe('2026-12-01');
    expect(normalizeMonthToFirst('2026-06')).not.toBe('2026-06-15');
  });
});

// ---- eg8: statusChangeSchema ----------------------------------------------

describe('statusChangeSchema — { to: payment_status }', () => {
  test('accepts valid status values', () => {
    for (const to of ['not_ready', 'ready', 'deferred', 'payment_ready', 'paid']) {
      expect(statusChangeSchema.safeParse({ to }).success).toBe(true);
    }
  });
  test('rejects unknown status / extra keys', () => {
    expect(statusChangeSchema.safeParse({ to: 'bogus' }).success).toBe(false);
    expect(statusChangeSchema.safeParse({}).success).toBe(false);
    expect(statusChangeSchema.safeParse({ to: 'paid', x: 1 }).success).toBe(false);
  });
});

// ---- 3xp: deferSchema -----------------------------------------------------

describe('deferSchema — { deferred_to_month: YYYY-MM }', () => {
  test('accepts a month key', () => {
    expect(deferSchema.safeParse({ deferred_to_month: '2026-07' }).success).toBe(true);
  });
  test('requires deferred_to_month explicitly', () => {
    expect(deferSchema.safeParse({}).success).toBe(false);
    expect(deferSchema.safeParse({ deferred_to_month: '2026-7' }).success).toBe(false);
  });
});

// ---- 3xp: reserveSchema ---------------------------------------------------

describe('reserveSchema — incoming/outgoing lines', () => {
  const line = {
    entry_id: 'e1',
    developer: 'Dev',
    project: 'Proj',
    amount: '1000.0000',
    currency: 'USD',
    source_month: '2026-06-01',
    target_month: '2026-07-01',
  };
  test('reserveLineSchema parses a line', () => {
    expect(reserveLineSchema.safeParse(line).success).toBe(true);
  });
  test('reserveSchema parses { incoming, outgoing }', () => {
    expect(reserveSchema.safeParse({ incoming: [line], outgoing: [] }).success).toBe(true);
    expect(reserveSchema.safeParse({ incoming: [], outgoing: [] }).success).toBe(true);
  });
});

// ---- 1uy: PaymentSplit request schemas (F-19) -----------------------------

describe('splitCreateSchema — POST body (month/devId come from path)', () => {
  const valid = {
    contractorId: 'c1',
    performerId: 'p1',
    amount: '500.00',
    currency: 'USD',
    payDate: null,
  };
  test('1. accepts a valid body; month/devId NOT in the body schema', () => {
    expect(splitCreateSchema.safeParse(valid).success).toBe(true);
    // month / devId are path/query, never the body — strict rejects them.
    expect(splitCreateSchema.safeParse({ ...valid, month: '2026-06' }).success).toBe(false);
    expect(splitCreateSchema.safeParse({ ...valid, devId: 'd1' }).success).toBe(false);
    // payDate optional
    const { payDate: _omit, ...noDate } = valid;
    expect(splitCreateSchema.safeParse(noDate).success).toBe(true);
    // payDate may be an iso date
    expect(splitCreateSchema.safeParse({ ...valid, payDate: '2026-06-10' }).success).toBe(true);
  });

  test('2. amount must be a positive string-decimal (money rule, >0)', () => {
    expect(splitCreateSchema.safeParse({ ...valid, amount: '0' }).success).toBe(false);
    expect(splitCreateSchema.safeParse({ ...valid, amount: '-5.00' }).success).toBe(false);
    expect(splitCreateSchema.safeParse({ ...valid, amount: 'abc' }).success).toBe(false);
    // number rejected (string-decimal discipline)
    expect(splitCreateSchema.safeParse({ ...valid, amount: 500 }).success).toBe(false);
  });

  test('3. currency must be 3 chars', () => {
    expect(splitCreateSchema.safeParse({ ...valid, currency: 'US' }).success).toBe(false);
    expect(splitCreateSchema.safeParse({ ...valid, currency: 'USDD' }).success).toBe(false);
  });
});

describe('splitUpdateSchema — PATCH body (S7/INV-17 deferred rejected)', () => {
  test('accepts field edits + status transition with expectedFrom/version', () => {
    expect(splitUpdateSchema.safeParse({ amount: '600.00' }).success).toBe(true);
    expect(splitUpdateSchema.safeParse({ currency: 'EUR' }).success).toBe(true);
    expect(splitUpdateSchema.safeParse({ payDate: null }).success).toBe(true);
    expect(
      splitUpdateSchema.safeParse({ status: 'ready', expectedFrom: 'not_ready', version: 1 })
        .success
    ).toBe(true);
  });

  test('4. S7/INV-17: status:"deferred" is rejected (not in the 4-value enum)', () => {
    expect(splitUpdateSchema.safeParse({ status: 'deferred' }).success).toBe(false);
    expect(
      splitUpdateSchema.safeParse({ status: 'deferred', expectedFrom: 'ready', version: 1 }).success
    ).toBe(false);
  });
});

describe('splitsQuerySchema — { month: YYYY-MM }', () => {
  test('5. accepts YYYY-MM; rejects YYYY-M / a full date', () => {
    expect(splitsQuerySchema.safeParse({ month: '2026-06' }).success).toBe(true);
    expect(splitsQuerySchema.safeParse({ month: '2026-6' }).success).toBe(false);
    expect(splitsQuerySchema.safeParse({ month: '2026-06-01' }).success).toBe(false);
    expect(splitsQuerySchema.safeParse({}).success).toBe(false);
  });
});

// ---- 2l5: entryGuardsSchema (#1, #2) --------------------------------------

describe('entryGuardsSchema — the full read-only guard bundle', () => {
  const bundle = {
    is_rates_ready: { ready: true, missing: [] },
    blocked_reason: null,
    entry_edit_locked: false,
    locked_for_reset: false,
    allowed_transitions: [{ to: 'ready', actor: 'curator', disabled: false, disabledHint: null }],
  };
  test('parses the full bundle', () => {
    expect(entryGuardsSchema.safeParse(bundle).success).toBe(true);
  });
  test('blocked_reason nullable; missing is string[]', () => {
    expect(
      entryGuardsSchema.safeParse({ ...bundle, blocked_reason: 'Не выбран плательщик' }).success
    ).toBe(true);
    expect(
      entryGuardsSchema.safeParse({
        ...bundle,
        is_rates_ready: { ready: false, missing: ['work_days', 'USD'] },
      }).success
    ).toBe(true);
    // a non-array `missing` fails
    expect(
      entryGuardsSchema.safeParse({
        ...bundle,
        is_rates_ready: { ready: false, missing: 'nope' },
      }).success
    ).toBe(false);
  });
});
