import { describe, expect, it } from 'bun:test';
import { and, eq } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import {
  CURATOR_SCOPED_TABLES,
  CURATOR_SHARED_TABLES,
  assertCuratorOwns,
  curatorScope,
} from './scope';
import { mkUser } from './test-helpers';

// Throwaway table standing in for a real owned table's curator_user_id column.
// The real owned tables (monthly_entries/doc_tasks/reimbursements) don't exist
// yet — they ship in the schema epic — so we exercise the helper exactly as
// call sites will, with a fixture column.
const fakeTable = pgTable('fake', {
  id: text('id').primaryKey(),
  curatorUserId: text('curator_user_id').notNull(),
  status: text('status'),
});
const fakeCol = fakeTable.curatorUserId;

describe('curatorScope', () => {
  it('1. curator → defined predicate bound to user.id (eq(col, id))', () => {
    const u = mkUser('curator', 'cur-A');
    const scope = curatorScope(u, fakeCol);
    expect(scope).toBeDefined();
    // Structural equality against the canonical eq() predicate for this id.
    expect(scope).toEqual(eq(fakeCol, 'cur-A'));
  });

  it('2. fd → undefined (no-op)', () => {
    expect(curatorScope(mkUser('fd'), fakeCol)).toBeUndefined();
  });

  it('3. docrole → undefined (no-op)', () => {
    expect(curatorScope(mkUser('docrole'), fakeCol)).toBeUndefined();
  });

  it('4. curator A vs curator B → predicates bound to different ids', () => {
    const a = curatorScope(mkUser('curator', 'A'), fakeCol);
    const b = curatorScope(mkUser('curator', 'B'), fakeCol);
    expect(a).toEqual(eq(fakeCol, 'A'));
    expect(b).toEqual(eq(fakeCol, 'B'));
    expect(a).not.toEqual(b as never);
  });

  it('5. composition: and() keeps curator scope, drops fd no-op', () => {
    const other = eq(fakeTable.status, 'open');
    const curatorCond = and(other, curatorScope(mkUser('curator', 'A'), fakeCol));
    const fdCond = and(other, curatorScope(mkUser('fd'), fakeCol));
    // curator: two conditions retained; fd: collapses to just `other`.
    expect(curatorCond).toEqual(and(other, eq(fakeCol, 'A')));
    expect(fdCond).toEqual(and(other));
  });

  it('6. purity: two calls produce independent, structurally-equal predicates', () => {
    const u = mkUser('curator', 'A');
    const first = curatorScope(u, fakeCol);
    const second = curatorScope(u, fakeCol);
    expect(first).not.toBe(second); // fresh object each call
    expect(first).toEqual(second as never);
  });
});

describe('routing constants', () => {
  it('7. CURATOR_SCOPED_TABLES is exactly the three owned tables', () => {
    const scoped: string[] = [...CURATOR_SCOPED_TABLES];
    expect(scoped.sort()).toEqual(
      ['doc_tasks', 'monthly_entries', 'reimbursements'].sort()
    );
  });

  it('8. CURATOR_SHARED_TABLES is the five shared tables and disjoint from scoped', () => {
    const shared: string[] = [...CURATOR_SHARED_TABLES];
    expect(shared.sort()).toEqual(
      [
        'assignments',
        'clients',
        'projects',
        'project_team_members',
        'timesheet_entries',
      ].sort()
    );
    // G-01: shared modules are NEVER scoped — the sets must be disjoint.
    const scoped = new Set<string>(CURATOR_SCOPED_TABLES);
    for (const t of CURATOR_SHARED_TABLES) {
      expect(scoped.has(t)).toBe(false);
    }
    // assignments in particular must NOT be scoped (overrides rbac §2.3).
    expect(scoped.has('assignments')).toBe(false);
  });
});

describe('assertCuratorOwns', () => {
  it('9. curator owns the row → true', () => {
    expect(assertCuratorOwns(mkUser('curator', 'A'), { curatorUserId: 'A' })).toBe(true);
  });

  it('10. curator + foreign row → false (write isolation)', () => {
    expect(assertCuratorOwns(mkUser('curator', 'A'), { curatorUserId: 'B' })).toBe(false);
  });

  it('11. fd and docrole own any row', () => {
    expect(assertCuratorOwns(mkUser('fd'), { curatorUserId: 'B' })).toBe(true);
    expect(assertCuratorOwns(mkUser('docrole'), { curatorUserId: 'B' })).toBe(true);
  });
});

// 12. Type-level: curatorScope only accepts a UserRole-typed user. Exercised at
// compile time by passing mkUser(...) (typed) above; an out-of-enum role would
// not typecheck (tsc --noEmit guards this).
