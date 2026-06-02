/**
 * resolve_work_days precedence (G-20 / INV-39) + work_hours (INV-40).
 *
 * Pure & DB-free: the caller loads the `rates` row and the `prod_calendar` row
 * and passes their `work_days` (or null when the row is absent). This keeps the
 * resolver unit-testable and lets timesheet (payroll-9f5) and payments
 * (payroll-b7w) share ONE precedence:
 *
 *   rates.work_days (row exists AND > 0) → prod_calendar[month].work_days → UNSET
 *
 * `0` is the lazy-created sentinel ("unset"), so it must fall through to
 * prod_calendar — never be treated as a real zero-working-day month.
 *
 * `workHours = resolveWorkDays * 8` (INV-40); UNSET ⇒ no calc / UI prompt.
 */

/** Sentinel returned when neither rates(>0) nor prod_calendar resolves a value. */
export const UNSET_WORK_DAYS = -1 as const;

export type WorkDaysInputs = {
  /** `rates.work_days` for the month, or null if no rates row exists. `0` = unset. */
  ratesWorkDays: number | null;
  /** `prod_calendar[month].work_days`, or null if no calendar row exists. */
  prodCalendarWorkDays: number | null;
};

/** Resolve the effective work_days for a month per the G-20 precedence. */
export function resolveWorkDays({ ratesWorkDays, prodCalendarWorkDays }: WorkDaysInputs): number {
  if (ratesWorkDays !== null && ratesWorkDays > 0) {
    return ratesWorkDays;
  }
  if (prodCalendarWorkDays !== null && prodCalendarWorkDays > 0) {
    return prodCalendarWorkDays;
  }
  return UNSET_WORK_DAYS;
}

/** Work hours for a month (INV-40, ×8). UNSET propagates (no calc). */
export function workHours(inputs: WorkDaysInputs): number {
  const days = resolveWorkDays(inputs);
  return days === UNSET_WORK_DAYS ? UNSET_WORK_DAYS : days * 8;
}
