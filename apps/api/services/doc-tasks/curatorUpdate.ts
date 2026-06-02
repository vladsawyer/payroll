import { docTasks } from '@payrollinc/database/schema';
import type { DocTaskCuratorPatch } from '@payrollinc/shared';
import { eq } from 'drizzle-orm';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { compoundGuardUpdate, type DbHandle } from '../../lib/guards';
import type { UserRole } from '../../lib/rbac';

/**
 * payroll-icw (F-27) — curator write path. The curator may set the free-text
 * `task` and toggle `docReady` on OWN doc_tasks rows only (G-01 auto-scope: a
 * foreign id is a 404, never 403, to avoid leaking existence). The curator never
 * writes `status` (DocRole's form-docs owns it).
 *
 * Domain rule (UR-27/G-03): when the resulting `docReady === 'ready'`, the
 * effective `task` (the patched value if present, else the stored value) must be
 * a non-empty trimmed string — else 422. The compound-guard (INV-14) supplies
 * the optimistic-version 409.
 */

export type DocTaskRow = typeof docTasks.$inferSelect;

const TASK_REQUIRED_FOR_READY = 'Заполните задачу перед переключением doc_ready в ready';

function isNonEmpty(v: string | null | undefined): boolean {
  return typeof v === 'string' && v.trim().length > 0;
}

export async function curatorUpdateDocTask(
  handle: DbHandle,
  user: { id: string; role: UserRole },
  id: string,
  expectedVersion: number,
  patch: DocTaskCuratorPatch
): Promise<DocTaskRow> {
  const [row] = (await handle.select().from(docTasks).where(eq(docTasks.id, id)).limit(1)) as [
    DocTaskRow?,
  ];
  if (!row) {
    throw new NotFoundError();
  }
  // Own-scope (G-01): a curator may only touch own rows → foreign id is 404.
  if (user.role === 'curator' && row.curatorUserId !== user.id) {
    throw new NotFoundError();
  }

  const set: Record<string, unknown> = {};
  if (patch.task !== undefined) {
    set.task = patch.task;
  }
  if (patch.docReady !== undefined) {
    set.docReady = patch.docReady;
  }

  // Domain guard: toggling docReady → ready requires a non-empty effective task.
  // Use the patched task when present, else the stored value (UR-27/G-03).
  if (patch.docReady === 'ready') {
    const effectiveTask = patch.task !== undefined ? patch.task : row.task;
    if (!isNonEmpty(effectiveTask)) {
      throw new ValidationError(TASK_REQUIRED_FOR_READY);
    }
  }

  return (await compoundGuardUpdate(
    handle,
    docTasks,
    {
      id,
      // Guard on the version only (status is not the curator's concern here);
      // the curator's status precondition is "any status the row is currently
      // in" — we still pass the current status to satisfy the compound-guard's
      // status predicate so it never spuriously 409s on an unrelated status.
      expectedFrom: row.status,
      expectedVersion,
      statusColumn: docTasks.status,
      set,
    },
    user.id
  )) as DocTaskRow;
}
