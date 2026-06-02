import { randomUUID } from 'node:crypto';
import { developers, projects, reimbursements, user } from '@payrollinc/database/schema';
import type {
  ApproveReimbursementInput,
  CreateReimbursementInput,
  PayReimbursementInput,
  RejectReimbursementInput,
  ReturnReimbursementInput,
  SendReimbursementInput,
  SetChargeTargetInput,
  UpdateReimbursementInput,
} from '@payrollinc/shared';
import { and, desc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { db } from '../db';
import { stampCreate } from '../lib/audit';
import { NotFoundError, ValidationError } from '../lib/errors';
import { compoundGuardUpdate } from '../lib/guards';
import { add, formatMoney } from '../lib/money';
import type { UserRole } from '../lib/rbac';
import { curatorScope } from '../lib/scope';
import { buildNotificationFor, createNotification, dispatchEmailNow } from './notifications';

/**
 * Reimbursements (F-24 / F-25 / F-26 — payroll-9kq).
 *
 * Curator-owned aggregate (`curator_user_id`, G-01) with a 6-state machine and
 * NO `ready` status (INV-21). This single service file holds:
 *   - the central `REIMB_TRANSITIONS` table (curator + FD edges),
 *   - curator CRUD + send/delete (curatorScope-applied, read-then-scope writes),
 *   - FD transitions approve/reject/return/pay + setChargeTarget (unscoped),
 *   - the project-tab read model `getProjectReimbursements` (unscoped, grouped).
 *
 * Concurrency: every transition runs through the INV-14 compound-guard
 * (`compoundGuardUpdate`) — a 0-row update re-reads → 409 ConflictError (status
 * /version mismatch) or 404 NotFoundError. Side effects (notification + email)
 * fire AFTER the business UPDATE commits and are best-effort (G-16): a failing
 * notification/email NEVER rolls back nor throws out of the transition.
 */

export type ReimbursementRow = typeof reimbursements.$inferSelect;

type ScopeUser = { id: string; role: UserRole };

/* ============================================================================
 * Central transition table (single source of truth, INV-21 / TR-3).
 * Curator edges: pending→sent, returned→sent.
 * FD edges: sent→approved, pending→approved, sent→returned, *→rejected,
 *           approved→paid. NO edge ever targets `ready`.
 * ==========================================================================*/

export const REIMB_TRANSITIONS: Record<string, readonly string[]> = {
  // curator
  pending: ['sent', 'approved', 'rejected'],
  returned: ['sent', 'rejected'],
  // fd
  sent: ['approved', 'returned', 'rejected'],
  approved: ['paid'],
  rejected: [],
  paid: [],
};

/** True iff `from → to` is a legal edge in the transition table. */
export function canTransition(from: string, to: string): boolean {
  return (REIMB_TRANSITIONS[from] ?? []).includes(to);
}

/* ============================================================================
 * Helpers
 * ==========================================================================*/

/** First-of-month of `now()` as a 'YYYY-MM-01' DATE string (ED-008). */
function firstOfThisMonth(): string {
  return `${new Date().toISOString().slice(0, 7)}-01`;
}

/** other ⇒ other_text non-empty (UR-24, belt-and-suspenders past Zod). */
function assertOtherText(category: string | undefined, otherText: string | null | undefined): void {
  if (category === 'other' && (otherText ?? '').trim().length === 0) {
    throw new ValidationError('Укажите описание категории');
  }
}

/** FK-validate dev_id / project_id exist AND are not soft-deleted (→ 422). */
async function assertFksValid(devId: string, projectId: string): Promise<void> {
  const [dev] = await db
    .select({ id: developers.id })
    .from(developers)
    .where(and(eq(developers.id, devId), isNull(developers.deletedAt)))
    .limit(1);
  if (!dev) {
    throw new ValidationError('Разработчик не найден или отключён');
  }
  const [proj] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), isNull(projects.deletedAt)))
    .limit(1);
  if (!proj) {
    throw new ValidationError('Проект не найден или отключён');
  }
}

/** Compose `and(...)` dropping undefined scope predicates (fd/docrole no-op). */
function scopedWhere(...preds: (SQL | undefined)[]): SQL | undefined {
  return and(...preds);
}

/* ============================================================================
 * Curator read paths (curatorScope-applied)
 * ==========================================================================*/

export async function listReimbursements(
  reqUser: ScopeUser,
  filters: { projectId?: string; status?: string } = {}
): Promise<ReimbursementRow[]> {
  const where = scopedWhere(
    curatorScope(reqUser, reimbursements.curatorUserId),
    filters.projectId ? eq(reimbursements.projectId, filters.projectId) : undefined,
    filters.status
      ? eq(reimbursements.status, filters.status as ReimbursementRow['status'])
      : undefined
  );
  return db.select().from(reimbursements).where(where).orderBy(desc(reimbursements.createdAt));
}

/** Read one row with curatorScope applied; 404 if missing OR out of scope. */
export async function getReimbursement(reqUser: ScopeUser, id: string): Promise<ReimbursementRow> {
  const [row] = await db
    .select()
    .from(reimbursements)
    .where(
      scopedWhere(eq(reimbursements.id, id), curatorScope(reqUser, reimbursements.curatorUserId))
    )
    .limit(1);
  if (!row) {
    throw new NotFoundError('Возмещение не найдено');
  }
  return row;
}

/* ============================================================================
 * Curator create / edit / delete
 * ==========================================================================*/

export async function createReimbursement(
  reqUser: ScopeUser,
  input: CreateReimbursementInput
): Promise<ReimbursementRow> {
  assertOtherText(input.category, input.other_text);
  if (Number.parseFloat(input.amount) <= 0) {
    throw new ValidationError('Сумма должна быть больше нуля');
  }
  await assertFksValid(input.dev_id, input.project_id);

  const [row] = await db
    .insert(reimbursements)
    .values({
      id: randomUUID(),
      month: firstOfThisMonth(),
      curatorUserId: reqUser.id,
      devId: input.dev_id,
      projectId: input.project_id,
      category: input.category,
      otherText: input.other_text ?? null,
      amount: input.amount,
      currency: input.currency,
      description: input.description ?? null,
      status: 'pending',
      desiredPayDate: input.desired_pay_date ?? null,
      chargeTarget: null,
      version: 1,
      createdBy: reqUser.id,
      ...stampCreate(reqUser.id),
    })
    .returning();
  return row;
}

/** Edit allowed ONLY when status ∈ {pending, returned} (UR-24) else 422. */
export async function updateReimbursement(
  reqUser: ScopeUser,
  id: string,
  patch: UpdateReimbursementInput
): Promise<ReimbursementRow> {
  const existing = await getReimbursement(reqUser, id); // read-then-scope (404 out of scope)
  if (existing.status !== 'pending' && existing.status !== 'returned') {
    throw new ValidationError(
      'Редактирование доступно только для черновика или возвращённой заявки'
    );
  }
  // re-validate other ⇒ other_text against the MERGED row.
  const nextCategory = patch.category ?? existing.category;
  const nextOtherText = patch.other_text !== undefined ? patch.other_text : existing.otherText;
  assertOtherText(nextCategory, nextOtherText);

  if (patch.dev_id !== undefined || patch.project_id !== undefined) {
    await assertFksValid(
      patch.dev_id ?? existing.devId ?? '',
      patch.project_id ?? existing.projectId ?? ''
    );
  }
  if (patch.amount !== undefined && Number.parseFloat(patch.amount) <= 0) {
    throw new ValidationError('Сумма должна быть больше нуля');
  }

  // Compound-guard on the current status keeps the optimistic version semantics.
  const set: Record<string, unknown> = {};
  if (patch.dev_id !== undefined) set.devId = patch.dev_id;
  if (patch.project_id !== undefined) set.projectId = patch.project_id;
  if (patch.category !== undefined) set.category = patch.category;
  if (patch.other_text !== undefined) set.otherText = patch.other_text;
  if (patch.amount !== undefined) set.amount = patch.amount;
  if (patch.currency !== undefined) set.currency = patch.currency;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.desired_pay_date !== undefined) set.desiredPayDate = patch.desired_pay_date;
  // clearing other_text when category != other keeps the row consistent.
  if (nextCategory !== 'other') set.otherText = null;

  const updated = (await compoundGuardUpdate(
    db,
    reimbursements,
    {
      id,
      expectedFrom: existing.status,
      expectedVersion: existing.version,
      statusColumn: reimbursements.status,
      set,
    },
    reqUser.id
  )) as ReimbursementRow;
  return updated;
}

/** Hard delete (INV-38) ONLY when status='pending' (UR-24) else 422. */
export async function deleteReimbursement(reqUser: ScopeUser, id: string): Promise<void> {
  const existing = await getReimbursement(reqUser, id); // read-then-scope (404 out of scope)
  if (existing.status !== 'pending') {
    throw new ValidationError('Удаление доступно только для черновика');
  }
  await db.delete(reimbursements).where(eq(reimbursements.id, id));
}

/* ============================================================================
 * Curator state machine — send (pending|returned → sent)
 * ==========================================================================*/

export async function sendReimbursement(
  reqUser: ScopeUser,
  id: string,
  input: SendReimbursementInput
): Promise<ReimbursementRow> {
  const existing = await getReimbursement(reqUser, id); // read-then-scope (404 out of scope)
  if (!canTransition(existing.status, 'sent')) {
    throw new ValidationError(`Недопустимый переход: ${existing.status} → sent`);
  }
  // returned → sent ALSO clears return_comment («Исправить и переотправить»).
  const updated = (await compoundGuardUpdate(
    db,
    reimbursements,
    {
      id,
      expectedFrom: existing.status,
      expectedVersion: input.version,
      statusColumn: reimbursements.status,
      set: { status: 'sent', returnComment: null },
    },
    reqUser.id
  )) as ReimbursementRow;
  return updated;
}

/* ============================================================================
 * FD transitions (unscoped — curatorScope no-op for fd) — read-then-act under
 * the optimistic compound-guard. Single-row aggregate: no cross-aggregate lock
 * (per payroll-ko7) — plain version guard suffices.
 * ==========================================================================*/

/** Read a row for an FD action (unscoped); 404 if missing. */
async function fdGetRow(id: string): Promise<ReimbursementRow> {
  const [row] = await db.select().from(reimbursements).where(eq(reimbursements.id, id)).limit(1);
  if (!row) {
    throw new NotFoundError('Возмещение не найдено');
  }
  return row;
}

/** «Утвердить» — sent|pending → approved; charge_target MANDATORY (G-18, INV-22). */
export async function approveReimbursement(
  reqUser: ScopeUser,
  id: string,
  input: ApproveReimbursementInput
): Promise<ReimbursementRow> {
  // Belt-and-suspenders past Zod (G-18): charge_target must be set.
  if (!input.charge_target) {
    throw new ValidationError('Источник списания обязателен при утверждении');
  }
  const existing = await fdGetRow(id);
  if (!canTransition(existing.status, 'approved')) {
    throw new ValidationError(`Недопустимый переход: ${existing.status} → approved`);
  }
  const updated = (await compoundGuardUpdate(
    db,
    reimbursements,
    {
      id,
      expectedFrom: existing.status,
      expectedVersion: input.version,
      statusColumn: reimbursements.status,
      // approved_at set EXPLICITLY (INV-22, NOT a DB default).
      set: {
        status: 'approved',
        chargeTarget: input.charge_target,
        approvedBy: reqUser.id,
        approvedAt: new Date(),
      },
    },
    reqUser.id
  )) as ReimbursementRow;
  return updated;
}

/** «Отклонить» — (sent|pending|returned) → rejected. */
export async function rejectReimbursement(
  reqUser: ScopeUser,
  id: string,
  input: RejectReimbursementInput
): Promise<ReimbursementRow> {
  const existing = await fdGetRow(id);
  if (!canTransition(existing.status, 'rejected')) {
    throw new ValidationError(`Недопустимый переход: ${existing.status} → rejected`);
  }
  const updated = (await compoundGuardUpdate(
    db,
    reimbursements,
    {
      id,
      expectedFrom: existing.status,
      expectedVersion: input.version,
      statusColumn: reimbursements.status,
      set: { status: 'rejected' },
    },
    reqUser.id
  )) as ReimbursementRow;
  return updated;
}

/** «Вернуть на доработку» — sent → returned. Fires reimbursement_returned. */
export async function returnReimbursement(
  reqUser: ScopeUser,
  id: string,
  input: ReturnReimbursementInput
): Promise<ReimbursementRow> {
  const existing = await fdGetRow(id);
  if (!canTransition(existing.status, 'returned')) {
    throw new ValidationError(`Недопустимый переход: ${existing.status} → returned`);
  }
  const updated = (await compoundGuardUpdate(
    db,
    reimbursements,
    {
      id,
      expectedFrom: existing.status,
      expectedVersion: input.version,
      statusColumn: reimbursements.status,
      set: { status: 'returned', returnComment: input.return_comment },
    },
    reqUser.id
  )) as ReimbursementRow;

  // Side effect AFTER commit (best-effort, G-16) — never rolls back the return.
  await fireReimbursementReturned(updated, reqUser.id, input.return_comment);
  return updated;
}

/** «Оплачено» — approved → paid. Fires payment_paid (in-app only, INV-45). */
export async function payReimbursement(
  reqUser: ScopeUser,
  id: string,
  input: PayReimbursementInput
): Promise<ReimbursementRow> {
  const existing = await fdGetRow(id);
  if (!canTransition(existing.status, 'paid')) {
    throw new ValidationError(`Недопустимый переход: ${existing.status} → paid`);
  }
  const updated = (await compoundGuardUpdate(
    db,
    reimbursements,
    {
      id,
      expectedFrom: existing.status,
      expectedVersion: input.version,
      statusColumn: reimbursements.status,
      set: { status: 'paid' },
    },
    reqUser.id
  )) as ReimbursementRow;

  // Side effect AFTER commit (best-effort, G-16) — never rolls back the payment.
  await firePaymentPaid(reqUser.id);
  return updated;
}

/** Set charge_target standalone — ANY status EXCEPT rejected (UR-25). */
export async function setChargeTarget(
  reqUser: ScopeUser,
  id: string,
  input: SetChargeTargetInput
): Promise<ReimbursementRow> {
  const existing = await fdGetRow(id);
  if (existing.status === 'rejected') {
    throw new ValidationError('Источник списания нельзя задать для отклонённой заявки');
  }
  // No status change; guard on the unchanged current status + version.
  const updated = (await compoundGuardUpdate(
    db,
    reimbursements,
    {
      id,
      expectedFrom: existing.status,
      expectedVersion: input.version,
      statusColumn: reimbursements.status,
      set: { chargeTarget: input.charge_target },
    },
    reqUser.id
  )) as ReimbursementRow;
  return updated;
}

/* ============================================================================
 * Best-effort post-commit side effects (G-16). The notification row is the
 * durable queue; an email/notification failure NEVER throws out of the
 * transition and NEVER rolls it back.
 * ==========================================================================*/

/** Resolve the curator (creator) email for the F-37 email side effect. */
async function curatorEmail(createdBy: string): Promise<string | null> {
  const [u] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, createdBy))
    .limit(1);
  return u?.email ?? null;
}

async function fireReimbursementReturned(
  row: ReimbursementRow,
  actorId: string,
  comment: string
): Promise<void> {
  try {
    const built = buildNotificationFor({ event: 'reimbursement_returned', payload: { comment } });
    const to = await curatorEmail(row.createdBy);
    const email =
      built.email && to
        ? { to, subject: built.email.subject, html: built.message, text: built.message }
        : undefined;
    const { id } = await createNotification(db, {
      type: built.type,
      message: built.message,
      forRole: built.forRole,
      createdBy: actorId,
      email,
    });
    if (email) {
      // best-effort single attempt; dispatchEmailNow never throws. The worker
      // (processEmailQueue) retries `failed`/`pending` rows with 3x backoff.
      await dispatchEmailNow(id);
    }
  } catch (err) {
    // Best-effort: log and swallow (G-16).
    console.error('[reimbursement_returned] side effect failed', err);
  }
}

async function firePaymentPaid(actorId: string): Promise<void> {
  try {
    const built = buildNotificationFor({ event: 'payment_paid' });
    await createNotification(db, {
      type: built.type,
      message: built.message,
      forRole: built.forRole,
      createdBy: actorId,
      // payment_paid is in-app ONLY (INV-45) — no email payload.
    });
  } catch (err) {
    console.error('[payment_paid] side effect failed', err);
  }
}

/* ============================================================================
 * Project-tab read model (UR-26 / F-26) — UNSCOPED by curator (shared module,
 * G-01). Groups rows by created_by (curator); per-status sums per currency
 * (never cross-currency summed — money helpers).
 * ==========================================================================*/

/** Per-status / per-currency sum (count + amountByCurrency string decimals). */
export type StatusSum = { count: number; amountByCurrency: Record<string, string> };

/** Service-level read model. `rows` are raw DB rows (the route serializes them
 *  to the wire `ProjectReimbursementsSummary` shape via `toWire`). */
export type ProjectReimbursementsResult = {
  rows: ReimbursementRow[];
  byCurator: {
    curatorUserId: string;
    curatorName: string;
    statusSums: Record<string, StatusSum>;
  }[];
  totals: Record<string, StatusSum>;
};

/** Add a row's amount into a per-status / per-currency accumulator. */
function accumulate(
  bucket: Record<string, StatusSum>,
  status: string,
  currency: string,
  amount: string
): void {
  let s = bucket[status];
  if (!s) {
    s = { count: 0, amountByCurrency: {} };
    bucket[status] = s;
  }
  s.count += 1;
  const prev = s.amountByCurrency[currency];
  s.amountByCurrency[currency] = formatMoney(prev ? add(prev, amount) : add('0', amount));
}

export async function getProjectReimbursements(
  _reqUser: ScopeUser,
  projectId: string
): Promise<ProjectReimbursementsResult> {
  // Intentionally NOT curatorScope-applied: shared «Проекты» module (G-01).
  const rows = await db
    .select()
    .from(reimbursements)
    .where(eq(reimbursements.projectId, projectId))
    .orderBy(desc(reimbursements.createdAt));

  if (rows.length === 0) {
    return { rows: [], byCurator: [], totals: {} };
  }

  // Resolve curator display names for the byCurator grouping.
  const curatorIds = [...new Set(rows.map((r) => r.createdBy))];
  const names = await db
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(inArray(user.id, curatorIds));
  const nameById = new Map(names.map((n) => [n.id, n.name]));

  const totals: Record<string, StatusSum> = {};
  const byCuratorMap = new Map<string, ProjectReimbursementsResult['byCurator'][number]>();

  for (const r of rows) {
    accumulate(totals, r.status, r.currency, r.amount);
    let group = byCuratorMap.get(r.createdBy);
    if (!group) {
      group = {
        curatorUserId: r.createdBy,
        curatorName: nameById.get(r.createdBy) ?? r.createdBy,
        statusSums: {},
      };
      byCuratorMap.set(r.createdBy, group);
    }
    accumulate(group.statusSums, r.status, r.currency, r.amount);
  }

  return { rows, byCurator: [...byCuratorMap.values()], totals };
}
