import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { docTasks } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import {
  type GraphIds,
  type SeededUsers,
  seedDocTask,
  seedGraph,
  seedUsers,
  truncatePayments,
} from '../payments/__fixtures__/payments-fixtures';
import { curatorUpdateDocTask } from './curatorUpdate';

/**
 * payroll-icw section C — curator write path. Curator sets `task` + toggles
 * `docReady`; docReady→ready requires a non-empty trimmed task (else 422,
 * UR-27/G-03). Own-scope (G-01) → foreign row 404. compound-guard 409 on stale
 * version (INV-14). Curator never writes `status`.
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
  curatorUserId: string;
  task?: string | null;
  docReady?: 'not_ready' | 'ready';
  status?: 'pending' | 'done';
  version?: number;
}): Promise<{ id: string; graph: GraphIds }> {
  const graph = await seedGraph({ curatorUserId: opts.curatorUserId, payoutCurrency: 'RUB' });
  const id = await seedDocTask({
    curatorUserId: opts.curatorUserId,
    devId: graph.devId,
    month: MONTH,
    task: opts.task ?? null,
    docReady: opts.docReady ?? 'not_ready',
    status: opts.status ?? 'pending',
    version: opts.version ?? 1,
  });
  return { id, graph };
}

const curatorA = () => ({ id: users.curator, role: 'curator' as const });
const curatorB = () => ({ id: users.curator2, role: 'curator' as const });

async function loadTask(id: string) {
  const [row] = await db.select().from(docTasks).where(eq(docTasks.id, id));
  return row;
}

describe('curatorUpdateDocTask', () => {
  test('C11: curator sets task on own row → version bumped', async () => {
    const { id } = await seedTask({ curatorUserId: users.curator });
    const row = await curatorUpdateDocTask(db, curatorA(), id, 1, { task: 'подготовить акт' });
    expect(row.task).toBe('подготовить акт');
    expect(row.version).toBe(2);
    expect((await loadTask(id)).task).toBe('подготовить акт');
  });

  test('C12: docReady→ready with empty task → 422, row unchanged', async () => {
    const { id } = await seedTask({ curatorUserId: users.curator, task: null });
    let err: unknown;
    try {
      await curatorUpdateDocTask(db, curatorA(), id, 1, { docReady: 'ready' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).message).toBe(
      'Заполните задачу перед переключением doc_ready в ready'
    );
    const after = await loadTask(id);
    expect(after.docReady).toBe('not_ready');
    expect(after.version).toBe(1);
  });

  test('C13: docReady→ready with task in same patch → 200', async () => {
    const { id } = await seedTask({ curatorUserId: users.curator, task: null });
    const row = await curatorUpdateDocTask(db, curatorA(), id, 1, {
      task: 'акт №1',
      docReady: 'ready',
    });
    expect(row.docReady).toBe('ready');
    expect(row.task).toBe('акт №1');
  });

  test('C14: docReady→ready with existing non-empty task (not in patch) → 200', async () => {
    const { id } = await seedTask({ curatorUserId: users.curator, task: 'старый акт' });
    const row = await curatorUpdateDocTask(db, curatorA(), id, 1, { docReady: 'ready' });
    expect(row.docReady).toBe('ready');
  });

  test('C15: whitespace-only task counts as empty → 422', async () => {
    const { id } = await seedTask({ curatorUserId: users.curator, task: null });
    let err: unknown;
    try {
      await curatorUpdateDocTask(db, curatorA(), id, 1, { task: '   ', docReady: 'ready' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    expect((await loadTask(id)).docReady).toBe('not_ready');
  });

  test('C16: docReady→not_ready never blocked (empty task)', async () => {
    const { id } = await seedTask({
      curatorUserId: users.curator,
      task: null,
      docReady: 'ready',
    });
    const row = await curatorUpdateDocTask(db, curatorA(), id, 1, { docReady: 'not_ready' });
    expect(row.docReady).toBe('not_ready');
  });

  test('C17: curator cannot touch another curator’s row → 404', async () => {
    const { id } = await seedTask({ curatorUserId: users.curator });
    let err: unknown;
    try {
      await curatorUpdateDocTask(db, curatorB(), id, 1, { task: 'hijack' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(NotFoundError);
    expect((await loadTask(id)).task).toBeNull();
  });

  test('C19: stale version → 409 + current_state', async () => {
    const { id } = await seedTask({ curatorUserId: users.curator });
    let err: unknown;
    try {
      await curatorUpdateDocTask(db, curatorA(), id, 99, { task: 'x' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as ConflictError).currentState).toBeDefined();
  });
});
