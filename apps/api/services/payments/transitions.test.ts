import { describe, expect, test } from 'bun:test';
import { ValidationError } from '../../lib/errors';
import {
  curatorTransitions,
  ENTRY_TRANSITIONS,
  fdTransitions,
  lookupTransition,
} from './transitions';

/**
 * payroll-eg8 TDD — the G-19.A matrix (E1–E12) as the test oracle. Pure,
 * table-driven. `transitions.ts` must transcribe §G-19.A verbatim; a drift test
 * (count == 12, partition {C:5, F:7}) guards against silent edits.
 */

type Row = {
  e: string;
  from: string;
  to: string;
  actor: 'curator' | 'fd';
  guard?: 'rates' | 'blocked_reason' | 'defer';
  sideEffect?: 'clear_defer' | 'reset_doc_tasks' | 'create_doc_task';
};

const MATRIX: Row[] = [
  { e: 'E1', from: 'not_ready', to: 'ready', actor: 'curator', guard: 'rates' },
  { e: 'E2', from: 'ready', to: 'not_ready', actor: 'curator' },
  { e: 'E3', from: 'not_ready', to: 'deferred', actor: 'curator', guard: 'defer' },
  { e: 'E4', from: 'ready', to: 'deferred', actor: 'curator', guard: 'defer' },
  { e: 'E5', from: 'deferred', to: 'not_ready', actor: 'curator', sideEffect: 'clear_defer' },
  { e: 'E6', from: 'ready', to: 'payment_ready', actor: 'fd', guard: 'blocked_reason' },
  { e: 'E7', from: 'ready', to: 'deferred', actor: 'fd', guard: 'defer' },
  { e: 'E8', from: 'deferred', to: 'ready', actor: 'fd' },
  { e: 'E9', from: 'deferred', to: 'payment_ready', actor: 'fd', guard: 'blocked_reason' },
  { e: 'E10', from: 'payment_ready', to: 'ready', actor: 'fd' },
  {
    e: 'E11',
    from: 'payment_ready',
    to: 'paid',
    actor: 'fd',
    guard: 'blocked_reason',
    // F-27 (payroll-icw): auto-create the closing-docs task for a paid RUB payout.
    sideEffect: 'create_doc_task',
  },
  { e: 'E12', from: 'paid', to: 'payment_ready', actor: 'fd', sideEffect: 'reset_doc_tasks' },
];

// ---- A1: every allowed (from,to,actor) found with right guard/sideEffect ----

describe('lookupTransition — E1–E12 found with annotations', () => {
  for (const r of MATRIX) {
    test(`${r.e}: ${r.from}→${r.to} (${r.actor})`, () => {
      const row = lookupTransition(r.from, r.to, r.actor);
      expect(row).toBeDefined();
      expect(row.guard).toBe(r.guard);
      expect(row.sideEffect).toBe(r.sideEffect);
    });
  }
});

// ---- A2/A3: actor partitions ----------------------------------------------

describe('actor partitions (INV-15/16)', () => {
  test('A2: curator transitions are exactly E1,E2,E3,E4,E5', () => {
    const pairs = curatorTransitions()
      .map((t) => `${t.from}→${t.to}`)
      .sort();
    expect(pairs).toEqual(
      [
        'not_ready→ready',
        'ready→not_ready',
        'not_ready→deferred',
        'ready→deferred',
        'deferred→not_ready',
      ].sort()
    );
    // no curator row touches payment_ready/paid
    expect(curatorTransitions().some((t) => t.to === 'payment_ready' || t.to === 'paid')).toBe(
      false
    );
  });

  test('A3: FD transitions are exactly E6..E12', () => {
    const pairs = fdTransitions()
      .map((t) => `${t.from}→${t.to}`)
      .sort();
    expect(pairs).toEqual(
      [
        'ready→payment_ready',
        'ready→deferred',
        'deferred→ready',
        'deferred→payment_ready',
        'payment_ready→ready',
        'payment_ready→paid',
        'paid→payment_ready',
      ].sort()
    );
  });
});

// ---- A4: FD never out of not_ready ----------------------------------------

describe('A4: FD never writes OUT of not_ready → 422', () => {
  for (const to of ['ready', 'not_ready', 'deferred', 'payment_ready', 'paid']) {
    test(`fd not_ready→${to} → 422`, () => {
      expect(() => lookupTransition('not_ready', to, 'fd')).toThrow(ValidationError);
    });
  }
});

// ---- A5: no-direct holes ---------------------------------------------------

describe('A5: no-direct pairs rejected', () => {
  const holes: Array<[string, string, 'curator' | 'fd']> = [
    ['not_ready', 'payment_ready', 'fd'],
    ['not_ready', 'paid', 'fd'],
    ['deferred', 'paid', 'fd'],
    ['ready', 'paid', 'fd'],
  ];
  for (const [from, to, actor] of holes) {
    test(`${actor} ${from}→${to} → 422`, () => {
      expect(() => lookupTransition(from, to, actor)).toThrow(ValidationError);
    });
  }
});

// ---- A6: paid has no curator transition -----------------------------------

describe('A6: paid has no curator transition', () => {
  for (const to of ['not_ready', 'ready', 'deferred', 'payment_ready']) {
    test(`curator paid→${to} → 422`, () => {
      expect(() => lookupTransition('paid', to, 'curator')).toThrow(ValidationError);
    });
  }
});

// ---- A7: actor mismatch is 422 not 403 ------------------------------------

describe('A7: actor mismatch is 422', () => {
  test('curator ready→payment_ready (FD-only E6) → 422', () => {
    let err: unknown;
    try {
      lookupTransition('ready', 'payment_ready', 'curator');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).status).toBe(422);
  });
});

// ---- Drift fence ----------------------------------------------------------

describe('matrix drift fence', () => {
  test('exactly 12 rows; partition {curator:5, fd:7}', () => {
    expect(ENTRY_TRANSITIONS.length).toBe(12);
    expect(ENTRY_TRANSITIONS.filter((t) => t.actor === 'curator').length).toBe(5);
    expect(ENTRY_TRANSITIONS.filter((t) => t.actor === 'fd').length).toBe(7);
  });
});
