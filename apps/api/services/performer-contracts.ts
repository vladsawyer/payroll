import { contractors, performerContracts } from '@payrollinc/database/schema';
import {
  displayContractor,
  type Jurisdiction,
  type PerformerContractCreate,
  type PerformerContractUpdate,
} from '@payrollinc/shared';
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../db';
import { ValidationError } from '../lib/errors';
import { isPgError, PG_UNIQUE_VIOLATION } from '../lib/pg-error';

/**
 * Performer contracts (Tier-N, hard CRUD, NO audit/soft-delete columns) —
 * F-11 / payroll-1ho. Each row links performer + contractor + jurisdiction +
 * contract_exists + template + date.
 *
 * Guards:
 *  - jurisdiction-consistency (UR-10): the contractor's jurisdiction must equal
 *    the contract's jurisdiction (RU contract → RU contractor). Checked BEFORE
 *    insert → 422.
 *  - UNIQUE(performer_id, contractor_id, jurisdiction) (INV-6): a duplicate is
 *    mapped from the Postgres unique violation to a 422 (not a 500).
 *
 * INV-12 (a contract_exists=true matching-jurisdiction contract is required to
 * save a split) is NOT enforced here — only stored. `splitContractGateSatisfied`
 * pins the exact predicate the split validator (F-19) will run.
 */

export type PerformerContractRow = typeof performerContracts.$inferSelect;
export type PerformerContractWithDisplay = PerformerContractRow & {
  displayName: string;
  contractorJurisdiction: Jurisdiction;
};

export const contractDuplicateMessage = 'договор для этой пары уже существует';
export const contractJurisdictionMismatchMessage =
  'Контрагент должен совпадать по юрисдикции с договором';

/** Throw 422 unless the contractor's jurisdiction matches the contract's. */
async function assertJurisdictionConsistent(contractorId: string, jurisdiction: Jurisdiction) {
  const [contractor] = await db
    .select({ jurisdiction: contractors.jurisdiction })
    .from(contractors)
    .where(eq(contractors.id, contractorId))
    .limit(1);
  if (!contractor) throw new ValidationError('Плательщик не найден');
  if (contractor.jurisdiction !== jurisdiction) {
    throw new ValidationError(contractJurisdictionMismatchMessage);
  }
}

/** Map a unique violation (INV-6) to a 422; rethrow anything else. */
function mapUniqueViolation(err: unknown): never {
  if (isPgError(err, PG_UNIQUE_VIOLATION)) {
    throw new ValidationError(contractDuplicateMessage);
  }
  throw err;
}

/** Contracts for a performer, joined to contractors for the display label. */
export async function listContractsForPerformer(
  performerId: string
): Promise<PerformerContractWithDisplay[]> {
  const rows = await db
    .select({ pc: performerContracts, c: contractors })
    .from(performerContracts)
    .innerJoin(contractors, eq(performerContracts.contractorId, contractors.id))
    .where(eq(performerContracts.performerId, performerId))
    .orderBy(asc(performerContracts.jurisdiction), asc(contractors.companyName));

  return rows.map(({ pc, c }) => {
    const label = displayContractor(c);
    return {
      ...pc,
      contractorJurisdiction: c.jurisdiction,
      displayName: c.deletedAt ? `${label} [Отключён]` : label,
    };
  });
}

export async function getContract(id: string): Promise<PerformerContractRow | undefined> {
  const [row] = await db
    .select()
    .from(performerContracts)
    .where(eq(performerContracts.id, id))
    .limit(1);
  return row;
}

export async function createContract(
  performerId: string,
  data: PerformerContractCreate,
  _userId: string
): Promise<PerformerContractRow> {
  await assertJurisdictionConsistent(data.contractorId, data.jurisdiction);
  try {
    const [row] = await db
      .insert(performerContracts)
      .values({
        id: crypto.randomUUID(),
        performerId,
        contractorId: data.contractorId,
        jurisdiction: data.jurisdiction,
        contractExists: data.contractExists ?? false,
        template: data.template ?? null,
        contractDate: data.contractDate ?? null,
      })
      .returning();
    return row;
  } catch (err) {
    return mapUniqueViolation(err);
  }
}

export async function updateContract(
  id: string,
  data: PerformerContractUpdate,
  _userId: string
): Promise<PerformerContractRow> {
  const existing = await getContract(id);
  if (!existing) throw new ValidationError('Договор не найден');

  const nextContractorId = data.contractorId ?? existing.contractorId;
  const nextJurisdiction = data.jurisdiction ?? existing.jurisdiction;
  // Re-check consistency whenever contractor or jurisdiction would change.
  if (data.contractorId !== undefined || data.jurisdiction !== undefined) {
    await assertJurisdictionConsistent(nextContractorId, nextJurisdiction);
  }

  const set: Partial<PerformerContractRow> = {};
  if (data.contractorId !== undefined) set.contractorId = data.contractorId;
  if (data.jurisdiction !== undefined) set.jurisdiction = data.jurisdiction;
  if (data.contractExists !== undefined) set.contractExists = data.contractExists;
  if (data.template !== undefined) set.template = data.template ?? null;
  if (data.contractDate !== undefined) set.contractDate = data.contractDate ?? null;

  try {
    const [row] = await db
      .update(performerContracts)
      .set(set)
      .where(eq(performerContracts.id, id))
      .returning();
    return row;
  } catch (err) {
    return mapUniqueViolation(err);
  }
}

/** Hard delete (no soft-delete on this Tier-N table). Allowed even when contract_exists=true. */
export async function deleteContract(id: string): Promise<{ id: string }> {
  await db.delete(performerContracts).where(eq(performerContracts.id, id));
  return { id };
}

/**
 * The exact INV-12 gate predicate the split validator (F-19) will run:
 *   EXISTS a performer_contracts row for (performer, contractor, jurisdiction)
 *   with contract_exists=true. Pinned here so this story keeps it answerable.
 */
export async function splitContractGateSatisfied(
  performerId: string,
  contractorId: string,
  jurisdiction: Jurisdiction
): Promise<boolean> {
  const [row] = await db
    .select({ id: performerContracts.id })
    .from(performerContracts)
    .where(
      and(
        eq(performerContracts.performerId, performerId),
        eq(performerContracts.contractorId, contractorId),
        eq(performerContracts.jurisdiction, jurisdiction),
        eq(performerContracts.contractExists, true)
      )
    )
    .limit(1);
  return row !== undefined;
}
