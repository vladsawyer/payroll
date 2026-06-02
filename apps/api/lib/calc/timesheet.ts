import type { DaysMap } from '@payrollinc/shared';
import { resolveWorkDays, UNSET_WORK_DAYS, type WorkDaysInputs } from './work-days';

/**
 * Pure timesheet calc helpers (payroll-cd8 / F-22). No DB — the caller loads
 * the `rates` + `prod_calendar` rows and passes their counts to
 * `workHoursFromInputs` (which reuses the G-20 precedence in `work-days.ts`).
 *
 * The per-day working/weekend mask is derived locally from `Date.getUTCDay()`
 * (UR-22) — RF holidays are NOT encoded per-day anywhere; prod_calendar only
 * supplies the COUNT used for `workHours = resolveWorkDays * 8` (INV-40).
 */

/** A `YYYY-MM` month key → its parts (year, 1-based month). */
function monthParts(month: string): { year: number; month: number } {
  const [y, m] = month.split('-');
  return { year: Number(y), month: Number(m) };
}

/**
 * Number of days in a month (28..31). `Date.UTC(y, m, 0)` is the LAST day of
 * month `m` (1-based: `m` is already next-month-index when 0-based, so day 0
 * rolls back to the last of the requested month). Guards the leap-Feb case.
 */
export function monthDays(month: string): number {
  const { year, month: m } = monthParts(month);
  return new Date(Date.UTC(year, m, 0)).getUTCDate();
}

/**
 * Is `(year, month, day)` a working day? Weekend = `getUTCDay() ∈ {0 (Sun), 6
 * (Sat)}` (UR-22). UTC so the classification is stable regardless of process TZ.
 * `month` is 1-based.
 */
export function isWorkingDay(year: number, month: number, day: number): boolean {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow !== 0 && dow !== 6;
}

/** The working day-numbers of a month (weekends excluded). Used by the FT 8h map. */
export function workingDaysList(month: string): number[] {
  const { year, month: m } = monthParts(month);
  const total = monthDays(month);
  const out: number[] = [];
  for (let d = 1; d <= total; d++) {
    if (isWorkingDay(year, m, d)) out.push(d);
  }
  return out;
}

/**
 * Sum a member's `days` map (total hours). Hours are 0.5-step decimals; summing
 * in tenths (×10 integers) avoids float drift (20 × 0.5 = exactly 10).
 */
export function sumDays(days: DaysMap): number {
  let tenths = 0;
  for (const v of Object.values(days)) {
    tenths += Math.round(v * 10);
  }
  return tenths / 10;
}

/** The resolved work-days source for the UI prompt signal (G-20 / INV-39). */
export type WorkHoursSource = 'rates' | 'prod_calendar' | 'unset';

export type WorkHoursResult = {
  workDays: number;
  /** `workDays * 8` (INV-40); 0 when unset. */
  workHours: number;
  source: WorkHoursSource;
};

/**
 * Resolve `{ workDays, workHours, source }` for a month from already-loaded
 * `rates`/`prod_calendar` counts (G-20 precedence: rates(>0) → prod_calendar →
 * UNSET). The `source` flag lets the route surface the «задайте work_days»
 * prompt instead of a silent 0 (INV-39). `workHours = workDays * 8` (INV-40).
 */
export function workHoursFromInputs(inputs: WorkDaysInputs): WorkHoursResult {
  const days = resolveWorkDays(inputs);
  if (days === UNSET_WORK_DAYS) {
    return { workDays: 0, workHours: 0, source: 'unset' };
  }
  const source: WorkHoursSource =
    inputs.ratesWorkDays !== null && inputs.ratesWorkDays > 0 ? 'rates' : 'prod_calendar';
  return { workDays: days, workHours: days * 8, source };
}
