import { describe, expect, test } from 'bun:test';
import {
  isWorkingDay,
  monthDays,
  sumDays,
  workHoursFromInputs,
  workingDaysList,
} from './timesheet';

/**
 * payroll-cd8 TDD — pure timesheet calc helpers (no DB).
 *
 * Weekend classification is purely `Date.getUTCDay() ∈ {0,6}` (UR-22) — RF
 * holidays are NOT encoded per-day anywhere; prod_calendar only supplies the
 * work_days COUNT used for `workHours = resolveWorkDays * 8` (INV-40).
 *
 * Reference month: June 2026 — the 1st is a Monday (deterministic weekday
 * assertions). Sat/Sun in June 2026: 6,7,13,14,20,21,27,28.
 */

describe('monthDays', () => {
  test('B9: 31-day month', () => {
    expect(monthDays('2026-01')).toBe(31);
  });
  test('B10: 30-day month', () => {
    expect(monthDays('2026-04')).toBe(30);
  });
  test('B11: Feb non-leap', () => {
    expect(monthDays('2026-02')).toBe(28);
  });
  test('B12: Feb leap (guards the Date.UTC(y,m,0) off-by-one)', () => {
    expect(monthDays('2024-02')).toBe(29);
  });
});

describe('isWorkingDay', () => {
  test('B13: weekday is working (2026-06-01 is Monday)', () => {
    expect(isWorkingDay(2026, 6, 1)).toBe(true);
  });
  test('B14: Saturday false (2026-06-06)', () => {
    expect(isWorkingDay(2026, 6, 6)).toBe(false);
  });
  test('B15: Sunday false (2026-06-07)', () => {
    expect(isWorkingDay(2026, 6, 7)).toBe(false);
  });
  test('B16: uses getUTCDay not local (stable regardless of TZ)', () => {
    // 2026-06-01 is a Monday in UTC. A local-time getDay near a TZ boundary
    // could flip; assert the UTC classification holds.
    expect(isWorkingDay(2026, 6, 1)).toBe(true);
    expect(isWorkingDay(2026, 6, 8)).toBe(true); // Monday
  });
});

describe('workingDaysList', () => {
  test('B17: excludes weekends (June 2026)', () => {
    const list = workingDaysList('2026-06');
    // Sat/Sun in June 2026: 6,7,13,14,20,21,27,28 → 22 working days.
    expect(list).not.toContain(6);
    expect(list).not.toContain(7);
    expect(list).not.toContain(13);
    expect(list).not.toContain(28);
    expect(list).toContain(1);
    expect(list).toContain(30);
    expect(list.length).toBe(22);
  });
});

describe('sumDays', () => {
  test('B18: sums values', () => {
    expect(sumDays({ '1': 8, '2': 8, '3': 4.5 })).toBe(20.5);
  });
  test('B19: empty is 0', () => {
    expect(sumDays({})).toBe(0);
  });
  test('B20: fractional 0.5 sums without float drift', () => {
    // 0.1+0.2 drift territory: 20 × 0.5 = exactly 10, not 9.9999…
    const days: Record<string, number> = {};
    for (let d = 1; d <= 20; d++) days[String(d)] = 0.5;
    expect(sumDays(days)).toBe(10);
  });
});

describe('workHoursFromInputs', () => {
  test('B21: rates set (>0) → source rates', () => {
    expect(workHoursFromInputs({ ratesWorkDays: 20, prodCalendarWorkDays: 21 })).toEqual({
      workDays: 20,
      workHours: 160,
      source: 'rates',
    });
  });
  test('B22: prod_calendar fallback (rates 0/unset)', () => {
    expect(workHoursFromInputs({ ratesWorkDays: 0, prodCalendarWorkDays: 21 })).toEqual({
      workDays: 21,
      workHours: 168,
      source: 'prod_calendar',
    });
    expect(workHoursFromInputs({ ratesWorkDays: null, prodCalendarWorkDays: 21 })).toEqual({
      workDays: 21,
      workHours: 168,
      source: 'prod_calendar',
    });
  });
  test('B23: UNSET sentinel (neither) → 0/0/unset', () => {
    expect(workHoursFromInputs({ ratesWorkDays: 0, prodCalendarWorkDays: null })).toEqual({
      workDays: 0,
      workHours: 0,
      source: 'unset',
    });
    expect(workHoursFromInputs({ ratesWorkDays: null, prodCalendarWorkDays: null })).toEqual({
      workDays: 0,
      workHours: 0,
      source: 'unset',
    });
  });
});
