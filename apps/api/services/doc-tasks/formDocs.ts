import { docTasks } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { compoundGuardUpdate, type DbHandle } from '../../lib/guards';
import type { UserRole } from '../../lib/rbac';
import type { DocTaskRow } from './curatorUpdate';

/**
 * payroll-icw (F-27) — DocRole «Сформировать документы»: status pending → done.
 *
 * DocRole is NOT curator-scoped (rbac §2.3 — DocRole sees all curators), so no
 * own-scope check here; the route's `requireRole(['docrole'])` is the only
 * access gate.
 *
 * Precondition (G-03): `docReady === 'ready'` AND `task` non-empty — else 422.
 * The compound-guard (INV-14) on `expectedFrom status='pending'` makes a re-call
 * on an already-`done` row a 409 (idempotent: 0 rows updated → current_state).
 */

const NOT_READY = 'Куратор ещё не подготовил задачу (doc_ready != ready или пустой task)';

function isNonEmpty(v: string | null | undefined): boolean {
  return typeof v === 'string' && v.trim().length > 0;
}

export async function formDocs(
  handle: DbHandle,
  user: { id: string; role: UserRole },
  id: string,
  expectedVersion: number
): Promise<DocTaskRow> {
  const [row] = (await handle.select().from(docTasks).where(eq(docTasks.id, id)).limit(1)) as [
    DocTaskRow?,
  ];
  if (!row) {
    throw new NotFoundError();
  }

  // Precondition (G-03): the curator must have prepared a non-empty task and set
  // docReady=ready. (Checked before the guard so it wins over a stale 409.)
  if (row.docReady !== 'ready' || !isNonEmpty(row.task)) {
    throw new ValidationError(NOT_READY);
  }

  return (await compoundGuardUpdate(
    handle,
    docTasks,
    {
      id,
      expectedFrom: 'pending',
      expectedVersion,
      statusColumn: docTasks.status,
      set: { status: 'done' },
    },
    user.id
  )) as DocTaskRow;
}
