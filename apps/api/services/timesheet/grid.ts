import {
  clientRoles,
  clients,
  developers,
  prodCalendar,
  projects,
  projectTeamMembers,
  rates,
  timesheetEntries,
} from '@payrollinc/database/schema';
import type {
  ClientTimesheetResponse,
  CurrencyAmount,
  DaysMap,
  TimesheetGridResponse,
  TimesheetGridRow,
} from '@payrollinc/shared';
import { daysMapSchema } from '@payrollinc/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { stampCreate, touchUpdated } from '../../lib/audit';
import {
  monthDays as calcMonthDays,
  isWorkingDay,
  sumDays,
  workHoursFromInputs,
} from '../../lib/calc/timesheet';
import { ConflictError, ValidationError } from '../../lib/errors';
import type { DbHandle } from '../../lib/guards';
import { add, type Decimal, div, formatMoney, mul, parseMoney } from '../../lib/money';
// Namespace import so the FACT-020/INV-29 test can spy on which resolver runs:
// the grid MUST call getEffectiveMemberRate (YYYY-MM-15), NEVER the assignment
// resolver (YYYY-MM-01).
import * as effectiveRate from '../effective-rate';

/**
 * Timesheet grid service (payroll-cd8 / F-22).
 *
 * `getGrid` builds the per-project-month grid: active members × the month's
 * days, the effective MEMBER rate (YYYY-MM-15, INV-28/29 — NOT the assignment
 * resolver), per-member overtime, day-column totals, and the «Исполнителю»
 * (single-currency) / «Заказчику» (multi-currency) money totals (string-decimals,
 * never JS float). `upsertEntry` is the cell-edit / FT-toggle persist path with
 * the optimistic-version compound guard (409) and a server step/cap/weekend
 * re-check (422).
 *
 * Shared module (G-01): NO per-curator row scoping.
 */

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** 'YYYY-MM' → 'YYYY-MM-01' (the date stored in the month column). */
function monthToFirst(month: string): string {
  return `${month}-01`;
}

/** A `YYYY-MM` month key → { year, month(1-based) }. */
function monthParts(month: string): { year: number; month: number } {
  const [y, m] = month.split('-');
  return { year: Number(y), month: Number(m) };
}

export type GetGridArgs = { projectId: string; month: string };

/**
 * Build the grid response for one project-month. Reuses `getEffectiveMemberRate`
 * (the YYYY-MM-15 member resolver) per row — this is the FACT-020/INV-29 anchor;
 * the assignment resolver (YYYY-MM-01) is never used here.
 */
export async function getGrid(
  handle: DbHandle,
  { projectId, month }: GetGridArgs
): Promise<TimesheetGridResponse> {
  const monthDate = monthToFirst(month);

  // Project name (for the per-project Card header).
  const [proj] = await handle
    .select({ name: projects.name })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  const projectName = proj?.name ?? '';

  // work_days precedence (G-20): rates.work_days(>0) → prod_calendar → unset.
  const [ratesRow] = await handle
    .select({ workDays: rates.workDays })
    .from(rates)
    .where(eq(rates.month, monthDate))
    .limit(1);
  const [pcRow] = await handle
    .select({ workDays: prodCalendar.workDays })
    .from(prodCalendar)
    .where(eq(prodCalendar.month, monthDate))
    .limit(1);
  const { workDays, workHours, source } = workHoursFromInputs({
    ratesWorkDays: ratesRow?.workDays ?? null,
    prodCalendarWorkDays: pcRow?.workDays ?? null,
  });

  // Active, non-deleted members for the project (NO curator scoping, G-01).
  const memberRows = await handle
    .select({
      memberId: projectTeamMembers.id,
      devId: projectTeamMembers.devId,
      performerId: projectTeamMembers.performerId,
      clientRoleId: projectTeamMembers.clientRoleId,
      name: developers.name,
      roleName: clientRoles.roleName,
    })
    .from(projectTeamMembers)
    .innerJoin(developers, eq(developers.id, projectTeamMembers.devId))
    .leftJoin(clientRoles, eq(clientRoles.id, projectTeamMembers.clientRoleId))
    .where(
      and(
        eq(projectTeamMembers.projectId, projectId),
        eq(projectTeamMembers.active, true),
        isNull(projectTeamMembers.deletedAt)
      )
    )
    .orderBy(developers.name, projectTeamMembers.id);

  // The month's timesheet rows keyed by team_member_id.
  const entryRows = await handle
    .select({
      teamMemberId: timesheetEntries.teamMemberId,
      days: timesheetEntries.days,
      version: timesheetEntries.version,
    })
    .from(timesheetEntries)
    .where(and(eq(timesheetEntries.projectId, projectId), eq(timesheetEntries.month, monthDate)));
  const daysByMember = new Map<string, DaysMap>();
  const versionByMember = new Map<string, number>();
  for (const e of entryRows) {
    daysByMember.set(e.teamMemberId, (e.days as DaysMap) ?? {});
    versionByMember.set(e.teamMemberId, e.version);
  }

  const dayTotalsTenths: Record<string, number> = {};
  const performerTotals = new Map<string, Decimal>(); // currency → running money sum
  const members: TimesheetGridRow[] = [];
  let totalFilledTenths = 0;

  for (const mem of memberRows) {
    const days = daysByMember.get(mem.memberId) ?? {};
    const totalHours = sumDays(days);
    totalFilledTenths += Math.round(totalHours * 10);

    // Member rate at YYYY-MM-15 (INV-28/29). Namespace call so it is spy-able.
    const rateRow = await effectiveRate.getEffectiveMemberRate(mem.memberId, month, handle);
    const rate = rateRow?.rate ?? null;
    const rateType = rateRow?.rateType ?? null;
    const rateCurrency = rateRow?.rateCurrency ?? null;

    // Overtime is suppressed when the norm is unset (no orange against a 0 norm).
    const overtime = source !== 'unset' && totalHours > workHours;

    // Column day-totals (only real working days carry hours, but sum what's stored).
    for (const [day, val] of Object.entries(days)) {
      dayTotalsTenths[day] = (dayTotalsTenths[day] ?? 0) + Math.round(val * 10);
    }

    // «Исполнителю»/«Заказчику» money: member-level pay, grouped by currency.
    if (rate !== null && rateCurrency !== null && totalHours > 0) {
      const memberPay = memberPayout(rateType, rate, totalHours, workDays);
      if (memberPay !== null) {
        const prev = performerTotals.get(rateCurrency);
        performerTotals.set(rateCurrency, prev === undefined ? memberPay : add(prev, memberPay));
      }
    }

    members.push({
      teamMemberId: mem.memberId,
      devId: mem.devId,
      name: mem.name,
      roleName: mem.roleName ?? null,
      performerId: mem.performerId ?? null,
      days,
      totalHours,
      overtime,
      rate,
      rateType,
      rateCurrency,
      // 0 when the member has no entry yet (cell-upsert sends this as If-Match).
      version: versionByMember.get(mem.memberId) ?? 0,
    });
  }

  const dayTotals: Record<string, number> = {};
  for (const [day, tenths] of Object.entries(dayTotalsTenths)) {
    dayTotals[day] = tenths / 10;
  }

  const totalsToPerformer: CurrencyAmount[] = [...performerTotals.entries()]
    .map(([currency, amount]) => ({ currency, amount: formatMoney(amount) }))
    .sort((a, b) => a.currency.localeCompare(b.currency));

  return {
    month,
    projectId,
    projectName,
    workDays,
    workHours,
    workHoursSource: source,
    monthDays: calcMonthDays(month),
    members,
    dayTotals,
    totalsToPerformer,
    // «Заказчику» mirrors the member-level totals (same grouping) for this
    // pre-sync display grid — the multi-currency view is the same money grouped.
    totalsToClient: totalsToPerformer,
    totalFilledHours: totalFilledTenths / 10,
  };
}

/**
 * The client-level timesheet: one grid per ACTIVE (non-deleted) project of the
 * client (UR-22 — единая для всех проектов заказчика сетка). Shared module
 * (G-01): NO per-curator scoping.
 */
export async function getClientTimesheet(
  handle: DbHandle,
  { clientId, month }: { clientId: string; month: string }
): Promise<ClientTimesheetResponse> {
  const [client] = await handle
    .select({ name: clients.name })
    .from(clients)
    .where(and(eq(clients.id, clientId), isNull(clients.deletedAt)))
    .limit(1);

  const projectRows = await handle
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.clientId, clientId), isNull(projects.deletedAt)))
    .orderBy(projects.name, projects.id);

  const grids: TimesheetGridResponse[] = [];
  for (const p of projectRows) {
    grids.push(await getGrid(handle, { projectId: p.id, month }));
  }

  return {
    clientId,
    clientName: client?.name ?? '',
    month,
    projects: grids,
  };
}

/**
 * Member-level payout in the rate currency (Decimal, never JS float). hourly →
 * `rate * hours`. monthly/daily → `(rate * manDays) / workDays` where
 * `manDays = round((hours/8)*100)/100`, when workDays>0; else null (cannot
 * project man-days without a norm — that member is left out of the totals).
 */
function memberPayout(
  rateType: string | null,
  rate: string,
  totalHours: number,
  workDays: number
): Decimal | null {
  if (rateType === 'hourly') {
    return mul(rate, String(totalHours));
  }
  if (workDays <= 0) return null;
  const manDays = String(Math.round((totalHours / 8) * 100) / 100);
  return div(mul(rate, manDays), parseMoney(String(workDays)));
}

export type UpsertEntryArgs = {
  projectId: string;
  teamMemberId: string;
  month: string;
  days: DaysMap;
  userId: string;
  /** Optimistic-version precondition (If-Match). 0 means "expect no row yet". */
  expectedVersion: number;
};

export type TimesheetEntryRow = typeof timesheetEntries.$inferSelect;

/**
 * Upsert one member's `days` map for a project-month (cell edit / FT toggle).
 * Server re-validates the map (step 0.5 / 0..24 / day key) AND rejects hours on
 * a non-working (weekend) day — defence-in-depth (the client disables weekend
 * cells, but the server must not trust it). INSERT … ON CONFLICT bumps version;
 * a stale `expectedVersion` against an existing row → ConflictError(409).
 */
export async function upsertEntry(
  handle: DbHandle,
  args: UpsertEntryArgs
): Promise<TimesheetEntryRow> {
  const { projectId, teamMemberId, month, days, userId, expectedVersion } = args;
  if (!MONTH_RE.test(month)) {
    throw new ValidationError('Некорректный месяц');
  }
  // Server-side re-check of step/cap/key (422 on violation).
  const parsed = daysMapSchema.safeParse(days);
  if (!parsed.success) {
    throw new ValidationError('Некорректные часы', parsed.error.issues);
  }
  // Reject hours on a non-working (weekend) day.
  const { year, month: m } = monthParts(month);
  for (const [day, val] of Object.entries(parsed.data)) {
    if (val > 0 && !isWorkingDay(year, m, Number(day))) {
      throw new ValidationError('Нельзя указывать часы в выходной день');
    }
  }

  const monthDate = monthToFirst(month);

  // Find the existing row (if any) to enforce the optimistic version.
  const [existing] = await handle
    .select()
    .from(timesheetEntries)
    .where(
      and(
        eq(timesheetEntries.month, monthDate),
        eq(timesheetEntries.projectId, projectId),
        eq(timesheetEntries.teamMemberId, teamMemberId)
      )
    )
    .limit(1);

  if (!existing) {
    // INSERT v1. A concurrent insert (unique-violation) surfaces as a conflict.
    const [row] = await handle
      .insert(timesheetEntries)
      .values({
        id: crypto.randomUUID(),
        month: monthDate,
        projectId,
        teamMemberId,
        days: parsed.data,
        version: 1,
        ...stampCreate(userId),
      })
      .returning();
    return row;
  }

  // Optimistic compound guard: update only when version matches.
  const updated = await handle
    .update(timesheetEntries)
    .set({ days: parsed.data, version: existing.version + 1, ...touchUpdated(userId) })
    .where(and(eq(timesheetEntries.id, existing.id), eq(timesheetEntries.version, expectedVersion)))
    .returning();
  if (updated.length === 1) {
    return updated[0];
  }
  // 0 rows → re-read for the conflict payload (the version moved under us).
  const [current] = await handle
    .select()
    .from(timesheetEntries)
    .where(eq(timesheetEntries.id, existing.id))
    .limit(1);
  throw new ConflictError(current);
}
