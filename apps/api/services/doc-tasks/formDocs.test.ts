import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { docTasks } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { ConflictError, ValidationError } from '../../lib/errors';
import {
  type SeededUsers,
  seedDocTask,
  seedGraph,
  seedUsers,
  truncatePayments,
} from '../payments/__fixtures__/payments-fixtures';
import { formDocs } from './formDocs';

/**
 * payroll-icw section D — DocRole form-docs (status pending→done). Precondition
 * (G-03): docReady='ready' AND non-empty task → else 422. compound-guard on
 * status='pending' (idempotent re-call → 409). DocRole is NOT curator-scoped.
 */

const MONTH = '2026-06-01';
let users: SeededUsers;

beforeAll(async () => {
  users = await seedUsers();
});
afterAll(async () => {
  await truncatePayments();
  await users.cleanup();
});
beforeEach(async () => {
  await truncatePayments();
});

async function seedTask(opts: {
  task?: string | null;
  docReady?: 'not_ready' | 'ready';
  status?: 'pending' | 'done';
  curatorUserId?: string;
  version?: number;
}): Promise<string> {
  const curatorUserId = opts.curatorUserId ?? users.curator;
  const graph = await seedGraph({ curatorUserId, payoutCurrency: 'RUB' });
  return seedDocTask({
    curatorUserId,
    devId: graph.devId,
    month: MONTH,
    task: opts.task ?? null,
    docReady: opts.docReady ?? 'not_ready',
    status: opts.status ?? 'pending',
    version: opts.version ?? 1,
  });
}

const docRole = () => ({ id: users.fd, role: 'docrole' as const });

async function loadTask(id: string) {
  const [row] = await db.select().from(docTasks).where(eq(docTasks.id, id));
  return row;
}

describe('formDocs', () => {
  test('D21: docReady=ready & non-empty task → status pending→done', async () => {
    const id = await seedTask({ task: 'акт', docReady: 'ready' });
    const row = await formDocs(db, docRole(), id, 1);
    expect(row.status).toBe('done');
    expect(row.version).toBe(2);
  });

  test('D22: docReady!=ready → 422, status unchanged', async () => {
    const id = await seedTask({ task: 'акт', docReady: 'not_ready' });
    let err: unknown;
    try {
      await formDocs(db, docRole(), id, 1);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).message).toBe(
      'Куратор ещё не подготовил задачу (doc_ready != ready или пустой task)'
    );
    expect((await loadTask(id)).status).toBe('pending');
  });

  test('D23: docReady=ready but empty task → 422', async () => {
    const id = await seedTask({ task: '   ', docReady: 'ready' });
    let err: unknown;
    try {
      await formDocs(db, docRole(), id, 1);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    expect((await loadTask(id)).status).toBe('pending');
  });

  test('D24: idempotent re-form on already-done → 409 current_state', async () => {
    const id = await seedTask({ task: 'акт', docReady: 'ready', status: 'done', version: 2 });
    let err: unknown;
    try {
      await formDocs(db, docRole(), id, 2);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
  });

  test('D25: DocRole NOT curator-scoped (forms another curator’s task)', async () => {
    const id = await seedTask({ task: 'акт', docReady: 'ready', curatorUserId: users.curator2 });
    const row = await formDocs(db, docRole(), id, 1);
    expect(row.status).toBe('done');
  });

  test('D27: stale version → 409 + current_state', async () => {
    const id = await seedTask({ task: 'акт', docReady: 'ready' });
    let err: unknown;
    try {
      await formDocs(db, docRole(), id, 99);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as ConflictError).currentState).toBeDefined();
  });
});
