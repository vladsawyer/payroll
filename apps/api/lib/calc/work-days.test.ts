import { describe, expect, test } from 'bun:test';
import { resolveWorkDays, UNSET_WORK_DAYS, workHours } from './work-days';

/**
 * resolve_work_days precedence (G-20 / INV-39) + work_hours (INV-40). Pure,
 * DB-free: the resolver is injected the rates row (or null) + prod_calendar row
 * (or null). `0` is the lazy-sentinel "unset" — it MUST fall through to
 * prod_calendar, never be treated as a real 0-day month.
 */

describe('resolveWorkDays (D)', () => {
  test('D19: rates.work_days wins when > 0', () => {
    expect(resolveWorkDays({ ratesWorkDays: 18, prodCalendarWorkDays: 19 })).toBe(18);
  });

  test('D20: 0 is unset → prod_calendar fallback', () => {
    expect(resolveWorkDays({ ratesWorkDays: 0, prodCalendarWorkDays: 19 })).toBe(19);
  });

  test('D21: no rates row → prod_calendar', () => {
    expect(resolveWorkDays({ ratesWorkDays: null, prodCalendarWorkDays: 21 })).toBe(21);
  });

  test('D22: neither → UNSET sentinel (not 0)', () => {
    expect(resolveWorkDays({ ratesWorkDays: null, prodCalendarWorkDays: null })).toBe(
      UNSET_WORK_DAYS
    );
    expect(resolveWorkDays({ ratesWorkDays: 0, prodCalendarWorkDays: null })).toBe(UNSET_WORK_DAYS);
  });
});

describe('workHours (D23)', () => {
  test('resolveWorkDays=19 → workHours=152 (×8)', () => {
    expect(workHours({ ratesWorkDays: 19, prodCalendarWorkDays: null })).toBe(152);
  });

  test('UNSET → workHours is UNSET (no calc)', () => {
    expect(workHours({ ratesWorkDays: null, prodCalendarWorkDays: null })).toBe(UNSET_WORK_DAYS);
  });
});
