import {
  assignments,
  contractors,
  paymentSplits,
  performerContracts,
} from '@payrollinc/database/schema';
import {
  type ContractorCreate,
  type ContractorUpdate,
  displayContractor,
  type Jurisdiction,
} from '@payrollinc/shared';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { activeOnly, softDelete, stampCreate, touchUpdated } from '../lib/audit';
import { ValidationError } from '../lib/errors';
import { isPgError, PG_CHECK_VIOLATION } from '../lib/pg-error';

/**
 * Contractors (Плательщик) registry (F-12 / payroll-34e).
 *
 * INV-13 single jurisdiction RU XOR US: the DB CHECK `contractors_jurisdiction_xor`
 * is the source of truth; the shared discriminated union rejects both-block
 * payloads at the edge (422). The service catches a raw CHECK violation (SQLSTATE
 * 23514) and maps it to a 422 backstop instead of a 500. `displayContractor`
 * (the single label source) is attached to every response as `displayName`.
 */

export type ContractorRow = typeof contractors.$inferSelect;
export type ContractorWithDisplay = ContractorRow & { displayName: string };

export const contractorReferencedMessage =
  'Нельзя удалить: плательщик используется в договорах/назначениях/сплитах';
export const contractorJurisdictionMessage = 'Допустима только одна юрисдикция (РФ или США)';

/** Attach the canonical display label to a row. */
export function withDisplay(row: ContractorRow): ContractorWithDisplay {
  const displayName = displayContractor(row);
  // History/picker contexts surface the disabled suffix.
  return { ...row, displayName: row.deletedAt ? `${displayName} [Отключён]` : displayName };
}

/** Map a Postgres CHECK violation (INV-13) to a typed 422; rethrow anything else. */
function mapCheckViolation(err: unknown): never {
  if (isPgError(err, PG_CHECK_VIOLATION)) {
    throw new ValidationError(contractorJurisdictionMessage);
  }
  throw err;
}

export type ListContractorsArgs = {
  q?: string;
  jurisdiction?: Jurisdiction;
  includeDeleted?: boolean;
};

export async function listContractors(
  args: ListContractorsArgs = {}
): Promise<ContractorWithDisplay[]> {
  const { q, jurisdiction, includeDeleted } = args;
  const conditions = [];
  if (!includeDeleted) conditions.push(activeOnly(contractors));
  if (jurisdiction) conditions.push(eq(contractors.jurisdiction, jurisdiction));

  const query = q?.trim();
  if (query) {
    // Trigram over BOTH name columns (the active-jurisdiction one is populated).
    conditions.push(
      sql`(similarity(${contractors.companyName}, ${query}) > 0 OR similarity(${contractors.usCompanyName}, ${query}) > 0)`
    );
    const rows = await db
      .select()
      .from(contractors)
      .where(and(...conditions))
      .orderBy(
        desc(
          sql`GREATEST(similarity(${contractors.companyName}, ${query}), similarity(${contractors.usCompanyName}, ${query}))`
        )
      );
    return rows.map(withDisplay);
  }

  const rows = await db
    .select()
    .from(contractors)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(contractors.companyName), asc(contractors.usCompanyName));
  return rows.map(withDisplay);
}

export async function getContractor(id: string): Promise<ContractorWithDisplay | undefined> {
  const [row] = await db
    .select()
    .from(contractors)
    .where(and(eq(contractors.id, id), isNull(contractors.deletedAt)))
    .limit(1);
  return row ? withDisplay(row) : undefined;
}

/**
 * Build the column object for a contractor from a (validated) discriminated-union
 * payload: only the active block's columns are set; the inactive block stays null.
 */
function columnsFor(data: ContractorCreate): Partial<ContractorRow> {
  if (data.jurisdiction === 'RU') {
    return {
      jurisdiction: 'RU',
      orgForm: data.orgForm,
      companyName: data.companyName,
      ruPhone: data.ruPhone ?? null,
      ruEmail: data.ruEmail ?? null,
      ruBankAccount: data.ruBankAccount ?? null,
      ruBankBik: data.ruBankBik ?? null,
      ruBankCorrAccount: data.ruBankCorrAccount ?? null,
      ruBankName: data.ruBankName ?? null,
      ruAddress: data.ruAddress ?? null,
    };
  }
  return {
    jurisdiction: 'US',
    usOrgForm: data.usOrgForm,
    usCompanyName: data.usCompanyName,
    usRegAuthority: data.usRegAuthority ?? null,
    usBank: data.usBank ?? null,
    usBeneficiary: data.usBeneficiary ?? null,
    usSwift: data.usSwift ?? null,
    usIban: data.usIban ?? null,
    usFullName: data.usFullName ?? null,
  };
}

export async function createContractor(
  data: ContractorCreate,
  userId: string
): Promise<ContractorWithDisplay> {
  return createContractorRaw(columnsFor(data), userId);
}

/**
 * Raw insert path (bypasses the discriminated union) — the CHECK backstop. Used
 * directly by tests to prove a both-blocks payload is mapped to 422 not 500.
 */
export async function createContractorRaw(
  values: Partial<ContractorRow>,
  userId: string
): Promise<ContractorWithDisplay> {
  try {
    const [row] = await db
      .insert(contractors)
      .values({
        id: crypto.randomUUID(),
        ...values,
        ...stampCreate(userId),
      } as typeof contractors.$inferInsert)
      .returning();
    return withDisplay(row);
  } catch (err) {
    return mapCheckViolation(err);
  }
}

export async function updateContractor(
  id: string,
  data: ContractorUpdate,
  userId: string
): Promise<ContractorWithDisplay> {
  // Only the active block's provided keys are written; jurisdiction is fixed.
  const { jurisdiction: _j, ...rest } = data;
  return updateContractorRaw(id, rest, userId);
}

export async function updateContractorRaw(
  id: string,
  values: Partial<ContractorRow>,
  userId: string
): Promise<ContractorWithDisplay> {
  try {
    const [row] = await db
      .update(contractors)
      .set({ ...values, ...touchUpdated(userId) })
      .where(and(eq(contractors.id, id), isNull(contractors.deletedAt)))
      .returning();
    return withDisplay(row);
  } catch (err) {
    return mapCheckViolation(err);
  }
}

/** True if the contractor is referenced by any active RESTRICT FK. */
export async function isContractorReferenced(contractorId: string): Promise<boolean> {
  const [{ referenced }] = await db.execute<{ referenced: boolean }>(sql`
    SELECT (
      EXISTS (SELECT 1 FROM ${assignments} WHERE ${assignments.contractorId} = ${contractorId} AND ${assignments.deletedAt} IS NULL)
      OR EXISTS (SELECT 1 FROM ${performerContracts} WHERE ${performerContracts.contractorId} = ${contractorId})
      OR EXISTS (SELECT 1 FROM ${paymentSplits} WHERE ${paymentSplits.contractorId} = ${contractorId})
    ) AS referenced
  `);
  return referenced === true;
}

export async function softDeleteContractor(id: string, userId: string): Promise<{ id: string }> {
  if (await isContractorReferenced(id)) {
    throw new ValidationError(contractorReferencedMessage);
  }
  await db
    .update(contractors)
    .set({ ...softDelete(), ...touchUpdated(userId) })
    .where(eq(contractors.id, id));
  return { id };
}
