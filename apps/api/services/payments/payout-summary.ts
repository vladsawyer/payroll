import {
  assignments,
  clientRoles,
  contractors,
  developers,
  monthlyEntries,
  paymentSplits,
  performers,
  projects,
  projectTeamMembers,
  user,
} from '@payrollinc/database/schema';
import { displayContractor } from '@payrollinc/shared';
import { and, asc, between, eq, inArray, isNull } from 'drizzle-orm';
import { NotFoundError } from '../../lib/errors';
import { formatDateRu, formatMoneyRu } from '../../lib/format';
import type { DbHandle } from '../../lib/guards';
import { add, formatMoney, parseMoney } from '../../lib/money';
import { computeEntryPayout } from './payout';
import { displayPerformer } from './performer-display';

/**
 * payroll-2pp — FD payout summary (F-20, UR-19). Read-only aggregate over ALL
 * curators' `monthly_entries` for a month/range (NO implicit curator self-scope,
 * contrast 8uk). The pure aggregators/formatter are the unit-test surface;
 * `listPayoutRows`/`getPayoutText` are the DB wrappers.
 *
 * INV-31 spine: every subtotal/total is a PER-CURRENCY map ({currency, amount}),
 * never a single scalar — a USD amount is never added to a RUB amount anywhere.
 */

export type PerCurrencyAmount = { currency: string; amount: string };

export type PayoutRow = {
  entryId: string;
  devId: string;
  devName: string;
  project: string;
  role: string | null;
  rateType: 'monthly' | 'hourly';
  rate: string | null;
  worked: string;
  payout: string;
  payoutCurrency: string;
  paymentStatus: string;
  curatorUserId: string;
  curator: string | null;
  payerId: string | null;
  payer: string | null;
  performerId: string | null;
  performer: string | null;
};

export type DeveloperGroup = {
  devId: string;
  devName: string;
  rows: PayoutRow[];
  subtotalsByCurrency: PerCurrencyAmount[];
};

export type StatusSection = {
  status: string;
  count: number;
  amountsByCurrency: PerCurrencyAmount[];
};

export type CurrencySection = { currency: string; total: string };

export type SummarySections = {
  statusSections: StatusSection[];
  currencySections: CurrencySection[];
};

export type PayoutSummary = {
  rows: PayoutRow[];
  groups: DeveloperGroup[];
  summary: SummarySections;
};

/** The 5 entry statuses, in display order. `deferred` exists here even though
 * splits never carry it (the entry can be deferred). */
const STATUS_ORDER = ['not_ready', 'ready', 'deferred', 'payment_ready', 'paid'] as const;

/**
 * Sum `amounts` (string-decimals) into a per-currency map, preserving INSERTION
 * order of first appearance. Never crosses currencies (INV-31). Output amounts
 * are DB-canonical 4-dp strings.
 */
function sumByCurrency(items: Array<{ currency: string; amount: string }>): PerCurrencyAmount[] {
  const order: string[] = [];
  const totals = new Map<string, ReturnType<typeof parseMoney>>();
  for (const { currency, amount } of items) {
    if (!totals.has(currency)) {
      order.push(currency);
      totals.set(currency, parseMoney('0'));
    }
    totals.set(currency, add(totals.get(currency)!, amount));
  }
  return order.map((currency) => ({ currency, amount: formatMoney(totals.get(currency)!) }));
}

/**
 * Group rows by `devId`; each group carries `devName`, its member rows, and the
 * per-currency subtotals (INV-31). Group insertion order follows first
 * appearance in `rows`.
 */
export function groupByDeveloper(rows: PayoutRow[]): DeveloperGroup[] {
  const order: string[] = [];
  const byDev = new Map<string, PayoutRow[]>();
  for (const r of rows) {
    if (!byDev.has(r.devId)) {
      order.push(r.devId);
      byDev.set(r.devId, []);
    }
    byDev.get(r.devId)!.push(r);
  }
  return order.map((devId) => {
    const members = byDev.get(devId)!;
    return {
      devId,
      devName: members[0].devName,
      rows: members,
      subtotalsByCurrency: sumByCurrency(
        members.map((m) => ({ currency: m.payoutCurrency, amount: m.payout }))
      ),
    };
  });
}

/**
 * The 6-section summary = 5 status sections (each a count + a per-currency amount
 * map) + per-currency grand totals. Every status bucket is always present (count
 * 0, empty amounts when no rows) so the layout is stable. INV-31 throughout.
 */
export function buildSummarySections(rows: PayoutRow[]): SummarySections {
  const statusSections: StatusSection[] = STATUS_ORDER.map((status) => {
    const members = rows.filter((r) => r.paymentStatus === status);
    return {
      status,
      count: members.length,
      amountsByCurrency: sumByCurrency(
        members.map((m) => ({ currency: m.payoutCurrency, amount: m.payout }))
      ),
    };
  });
  const currencySections: CurrencySection[] = sumByCurrency(
    rows.map((r) => ({ currency: r.payoutCurrency, amount: r.payout }))
  ).map((c) => ({ currency: c.currency, total: c.amount }));
  return { statusSections, currencySections };
}

/** Build the `{ rows, groups, summary }` snapshot from a filtered row set. */
export function buildSummary(rows: PayoutRow[]): PayoutSummary {
  return { rows, groups: groupByDeveloper(rows), summary: buildSummarySections(rows) };
}

// ---- Payout text (per-entry copyable выписка) ------------------------------

export type PayoutTextSplit = {
  payer: string;
  amount: string;
  currency: string;
  payDate: string | null;
};

export type PayoutTextData = {
  devName: string;
  month: string;
  splits: PayoutTextSplit[];
};

const NO_DATE = '— не указана —';

/** 'YYYY-MM' or 'YYYY-MM-DD' → ru-RU «LLLL yyyy» (e.g. «июнь 2026»). */
function formatMonthRu(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, 1));
  return new Intl.DateTimeFormat('ru-RU', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

/**
 * Deterministic ru-RU multi-line payout text for one entry. Header (developer +
 * month), one line per split (payer ЮЛ + amount + currency + pay_date), then a
 * per-currency total block (INV-31 — never one combined sum). The exact line
 * format is load-bearing (copied to clipboard). Uses the ru-RU Intl helpers
 * (never raw `toFixed`).
 */
export function formatPayoutText(data: PayoutTextData): string {
  const lines: string[] = [];
  lines.push(`Выплата — ${data.devName}`);
  lines.push(`Месяц: ${formatMonthRu(data.month)}`);
  lines.push('');

  if (data.splits.length === 0) {
    lines.push('Сплитов нет');
    return lines.join('\n');
  }

  for (const s of data.splits) {
    const money = formatMoneyRu(parseMoney(s.amount), s.currency);
    const date = s.payDate ? formatDateRu(new Date(`${s.payDate}T00:00:00Z`)) : NO_DATE;
    lines.push(`${s.payer}: ${money} (выплата ${date})`);
  }

  lines.push('');
  const totals = sumByCurrency(
    data.splits.map((s) => ({ currency: s.currency, amount: s.amount }))
  );
  for (const t of totals) {
    lines.push(`Итого ${t.currency}: ${formatMoneyRu(parseMoney(t.amount), t.currency)}`);
  }
  return lines.join('\n');
}

// ---- DB wrappers -----------------------------------------------------------

export type PayoutFilters = {
  month: string;
  endMonth: string;
  developerIds?: string[];
  projectIds?: string[];
  paymentStatuses?: string[];
  payerIds?: string[];
  curatorIds?: string[];
};

/**
 * FD-scope query: all curators' entries for `month..endMonth`. Each optional
 * filter becomes an `inArray` ONLY when its array is non-empty (empty/omitted ⇒
 * no constraint). NO implicit curator self-scope. Payout computed per row.
 */
export async function listPayoutRows(
  handle: DbHandle,
  filters: PayoutFilters
): Promise<PayoutRow[]> {
  const { month, endMonth } = filters;
  const conds = [between(monthlyEntries.month, month, endMonth)];
  if (filters.developerIds?.length) {
    conds.push(inArray(monthlyEntries.devId, filters.developerIds));
  }
  if (filters.projectIds?.length) {
    conds.push(inArray(assignments.projectId, filters.projectIds));
  }
  if (filters.paymentStatuses?.length) {
    // biome-ignore lint/suspicious/noExplicitAny: the enum column accepts the validated status strings.
    conds.push(inArray(monthlyEntries.paymentStatus, filters.paymentStatuses as any));
  }
  if (filters.payerIds?.length) {
    conds.push(inArray(assignments.contractorId, filters.payerIds));
  }
  if (filters.curatorIds?.length) {
    conds.push(inArray(monthlyEntries.curatorUserId, filters.curatorIds));
  }

  const rows = await handle
    .select({
      entryId: monthlyEntries.id,
      devId: monthlyEntries.devId,
      devName: developers.name,
      project: projects.name,
      role: clientRoles.roleName,
      rateType: assignments.rateType,
      payoutCurrency: assignments.payoutCurrency,
      worked: monthlyEntries.worked,
      assignmentId: monthlyEntries.assignmentId,
      month: monthlyEntries.month,
      paymentStatus: monthlyEntries.paymentStatus,
      curatorUserId: monthlyEntries.curatorUserId,
      curator: user.name,
      payerId: assignments.contractorId,
      // Both name blocks + the markers `displayContractor`/`displayPerformer`
      // need to coalesce RU vs US (M1: US payers/performers rendered blank).
      payerJurisdiction: contractors.jurisdiction,
      payerCompanyName: contractors.companyName,
      payerUsCompanyName: contractors.usCompanyName,
      payerOrgForm: contractors.orgForm,
      payerUsOrgForm: contractors.usOrgForm,
      performerId: monthlyEntries.performerId,
      performerFullName: performers.fullName,
      performerUsFullName: performers.usFullName,
      performerOrgName: performers.orgName,
    })
    .from(monthlyEntries)
    .innerJoin(assignments, eq(assignments.id, monthlyEntries.assignmentId))
    .innerJoin(developers, eq(developers.id, monthlyEntries.devId))
    .innerJoin(projects, eq(projects.id, assignments.projectId))
    .leftJoin(user, eq(user.id, monthlyEntries.curatorUserId))
    .leftJoin(
      projectTeamMembers,
      and(
        eq(projectTeamMembers.projectId, assignments.projectId),
        eq(projectTeamMembers.devId, monthlyEntries.devId),
        eq(projectTeamMembers.curatorUserId, monthlyEntries.curatorUserId),
        isNull(projectTeamMembers.deletedAt)
      )
    )
    .leftJoin(clientRoles, eq(clientRoles.id, projectTeamMembers.clientRoleId))
    .leftJoin(contractors, eq(contractors.id, assignments.contractorId))
    .leftJoin(performers, eq(performers.id, monthlyEntries.performerId))
    .where(and(...conds));

  const out: PayoutRow[] = [];
  for (const r of rows) {
    const computed = await computeEntryPayout(handle, {
      assignmentId: r.assignmentId,
      month: r.month,
      worked: r.worked,
      rateType: r.rateType,
      payoutCurrency: r.payoutCurrency,
    });
    out.push({
      entryId: r.entryId,
      devId: r.devId,
      devName: r.devName,
      project: r.project,
      role: r.role,
      rateType: r.rateType,
      rate: computed.rate,
      worked: r.worked,
      payout: computed.payout,
      payoutCurrency: r.payoutCurrency,
      paymentStatus: r.paymentStatus,
      curatorUserId: r.curatorUserId,
      curator: r.curator,
      payerId: r.payerId,
      payer:
        r.payerId && r.payerJurisdiction
          ? displayContractor({
              id: r.payerId,
              jurisdiction: r.payerJurisdiction,
              companyName: r.payerCompanyName,
              usCompanyName: r.payerUsCompanyName,
              orgForm: r.payerOrgForm,
              usOrgForm: r.payerUsOrgForm,
            })
          : null,
      performerId: r.performerId,
      performer: displayPerformer({
        fullName: r.performerFullName,
        usFullName: r.performerUsFullName,
        orgName: r.performerOrgName,
      }),
    });
  }
  return out;
}

/**
 * Render the payout text for an entry (FD scope). Reads `payment_splits` for
 * `(month, dev_id)` (the authoritative routing record) joined to the payer ЮЛ.
 * Missing entry → 404.
 */
export async function getPayoutText(handle: DbHandle, args: { entryId: string }): Promise<string> {
  const [entry] = await handle
    .select({
      devId: monthlyEntries.devId,
      month: monthlyEntries.month,
      devName: developers.name,
    })
    .from(monthlyEntries)
    .innerJoin(developers, eq(developers.id, monthlyEntries.devId))
    .where(eq(monthlyEntries.id, args.entryId))
    .limit(1);
  if (!entry) {
    throw new NotFoundError();
  }

  const splits = await handle
    .select({
      amount: paymentSplits.amount,
      currency: paymentSplits.currency,
      payDate: paymentSplits.payDate,
      payer: contractors.companyName,
      payerUs: contractors.usCompanyName,
    })
    .from(paymentSplits)
    .leftJoin(contractors, eq(contractors.id, paymentSplits.contractorId))
    .where(and(eq(paymentSplits.month, entry.month), eq(paymentSplits.devId, entry.devId)))
    .orderBy(asc(paymentSplits.createdAt));

  return formatPayoutText({
    devName: entry.devName,
    month: entry.month,
    splits: splits.map((s) => ({
      payer: s.payer ?? s.payerUs ?? 'Плательщик',
      amount: s.amount,
      currency: s.currency,
      payDate: s.payDate,
    })),
  });
}
