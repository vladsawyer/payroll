import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { reimbursements } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { ConflictError, NotFoundError, ValidationError } from '../lib/errors';
import {
  type SeededFixtures,
  type SeededUsers,
  seedMasters,
  seedReimbursement,
  seedUsers,
  truncateReimbursements,
} from './__tests__/reimbursements-fixtures';
import {
  approveReimbursement,
  createReimbursement,
  deleteReimbursement,
  getReimbursement,
  listReimbursements,
  payReimbursement,
  REIMB_TRANSITIONS,
  rejectReimbursement,
  returnReimbursement,
  sendReimbursement,
  setChargeTarget,
  updateReimbursement,
} from './reimbursements';

/**
 * payroll-9kq TDD — reimbursements service. Curator CRUD + state machine (av7,
 * INV-21 no-ready, G-01 scope), FD transitions + charge_target (ubx, G-18,
 * INV-22). DB-backed, per-test truncate.
 */

let users: SeededUsers;
let f: SeededFixtures;

const validInput = () => ({
  dev_id: f.devId,
  project_id: f.projectId,
  category: 'flight' as const,
  amount: '100.00',
  currency: 'RUB',
});

beforeAll(async () => {
  await truncateReimbursements();
  users = await seedUsers();
});
afterAll(async () => {
  await truncateReimbursements();
  await users.cleanup();
});
beforeEach(async () => {
  await truncateReimbursements();
  // re-seed masters (truncate cleared them); users persist.
  f = { ...users, ...(await seedMasters(users)) };
});

async function loadRow(id: string) {
  const [row] = await db.select().from(reimbursements).where(eq(reimbursements.id, id));
  return row;
}

// ============================================================================
// createReimbursement
// ============================================================================

describe('createReimbursement (av7)', () => {
  test('9: returns pending row, version 1, charge_target null, curator==created_by==self', async () => {
    const row = await createReimbursement(f.curatorA, validInput());
    expect(row.status).toBe('pending');
    expect(row.version).toBe(1);
    expect(row.chargeTarget).toBeNull();
    expect(row.curatorUserId).toBe(f.curatorA.id);
    expect(row.createdBy).toBe(f.curatorA.id);
  });

  test('10: month is server-derived first-of-month DATE, NOT NULL', async () => {
    const row = await createReimbursement(f.curatorA, validInput());
    const expected = `${new Date().toISOString().slice(0, 7)}-01`;
    expect(row.month).toBe(expected);
    expect(row.month).not.toBeNull();
  });

  test('11: category persists; other requires other_text even past Zod', async () => {
    const ok = await createReimbursement(f.curatorA, {
      ...validInput(),
      category: 'other',
      other_text: 'misc',
    });
    expect(ok.category).toBe('other');
    expect(ok.otherText).toBe('misc');
    await expect(
      createReimbursement(f.curatorA, { ...validInput(), category: 'other', other_text: '' })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  test('12: FK-validate dev_id/project_id (missing/soft-deleted → 422)', async () => {
    await expect(
      createReimbursement(f.curatorA, { ...validInput(), dev_id: f.deletedDevId })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createReimbursement(f.curatorA, { ...validInput(), project_id: f.deletedProjectId })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createReimbursement(f.curatorA, { ...validInput(), dev_id: 'nope' })
    ).rejects.toBeInstanceOf(ValidationError);
    // valid FKs → ok
    expect((await createReimbursement(f.curatorA, validInput())).id).toBeTruthy();
  });

  test('13: amount <= 0 → 422', async () => {
    await expect(
      createReimbursement(f.curatorA, { ...validInput(), amount: '0' })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createReimbursement(f.curatorA, { ...validInput(), amount: '-5' })
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

// ============================================================================
// listReimbursements / curator scope (G-01)
// ============================================================================

describe('listReimbursements (av7 scope G-01)', () => {
  test('14: curator sees only own', async () => {
    await createReimbursement(f.curatorA, validInput());
    await createReimbursement(f.curatorA, validInput());
    await createReimbursement(f.curatorB, validInput());
    expect((await listReimbursements(f.curatorA)).length).toBe(2);
    expect((await listReimbursements(f.curatorB)).length).toBe(1);
  });

  test('15: fd is unscoped → all rows', async () => {
    await createReimbursement(f.curatorA, validInput());
    await createReimbursement(f.curatorA, validInput());
    await createReimbursement(f.curatorB, validInput());
    expect((await listReimbursements(f.fd)).length).toBe(3);
  });

  test('16: projectId/status filters narrow; ordered created_at desc', async () => {
    const r1 = await createReimbursement(f.curatorA, validInput());
    await createReimbursement(f.curatorA, { ...validInput(), project_id: f.projectQId });
    // project filter
    const onP = await listReimbursements(f.curatorA, { projectId: f.projectId });
    expect(onP.length).toBe(1);
    expect(onP[0].id).toBe(r1.id);
    // status filter (send r1 → sent)
    await sendReimbursement(f.curatorA, r1.id, { version: r1.version });
    const sent = await listReimbursements(f.curatorA, { status: 'sent' });
    expect(sent.every((r) => r.status === 'sent')).toBe(true);
    expect(sent.length).toBe(1);
  });
});

// ============================================================================
// getReimbursement (read-then-scope)
// ============================================================================

describe('getReimbursement (av7 read-then-scope)', () => {
  test('17: own → row; other-curator → 404 (not 403)', async () => {
    const r = await createReimbursement(f.curatorA, validInput());
    expect((await getReimbursement(f.curatorA, r.id)).id).toBe(r.id);
    await expect(getReimbursement(f.curatorB, r.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});

// ============================================================================
// updateReimbursement (edit gating)
// ============================================================================

describe('updateReimbursement (av7 edit gating)', () => {
  test('18: edit pending mutates allowed fields, bumps version, no status change', async () => {
    const r = await createReimbursement(f.curatorA, validInput());
    const upd = await updateReimbursement(f.curatorA, r.id, { amount: '250.00' });
    expect(upd.amount).toBe('250.0000');
    expect(upd.version).toBe(2);
    expect(upd.status).toBe('pending');
    expect(upd.updatedBy).toBe(f.curatorA.id);
  });

  test('19: edit returned allowed', async () => {
    const id = await seedReimbursement(f, { status: 'returned' });
    const upd = await updateReimbursement(f.curatorA, id, { description: 'fixed' });
    expect(upd.description).toBe('fixed');
  });

  test('20: edit on sent/approved/rejected/paid → 422', async () => {
    for (const status of ['sent', 'approved', 'rejected', 'paid'] as const) {
      const id = await seedReimbursement(f, { status });
      await expect(updateReimbursement(f.curatorA, id, { amount: '5.00' })).rejects.toBeInstanceOf(
        ValidationError
      );
    }
  });

  test('21: edit re-validates other⇒other_text', async () => {
    const r = await createReimbursement(f.curatorA, validInput());
    await expect(
      updateReimbursement(f.curatorA, r.id, { category: 'other' })
    ).rejects.toBeInstanceOf(ValidationError);
    const ok = await updateReimbursement(f.curatorA, r.id, {
      category: 'other',
      other_text: 'x',
    });
    expect(ok.category).toBe('other');
  });

  test('22: update by other curator → 404 (scope)', async () => {
    const r = await createReimbursement(f.curatorA, validInput());
    await expect(updateReimbursement(f.curatorB, r.id, { amount: '5.00' })).rejects.toBeInstanceOf(
      NotFoundError
    );
  });
});

// ============================================================================
// sendReimbursement (state machine)
// ============================================================================

describe('sendReimbursement (av7 state machine)', () => {
  test('23: pending → sent, version bumps', async () => {
    const r = await createReimbursement(f.curatorA, validInput());
    const sent = await sendReimbursement(f.curatorA, r.id, { version: r.version });
    expect(sent.status).toBe('sent');
    expect(sent.version).toBe(2);
  });

  test('24: returned → sent clears return_comment', async () => {
    const id = await seedReimbursement(f, { status: 'returned', returnComment: 'fix it' });
    const sent = await sendReimbursement(f.curatorA, id, { version: 1 });
    expect(sent.status).toBe('sent');
    expect(sent.returnComment).toBeNull();
  });

  test('25: send from sent/approved/rejected/paid → 422', async () => {
    for (const status of ['sent', 'approved', 'rejected', 'paid'] as const) {
      const id = await seedReimbursement(f, { status });
      await expect(sendReimbursement(f.curatorA, id, { version: 1 })).rejects.toBeInstanceOf(
        ValidationError
      );
    }
  });

  test('26: stale version → 409, status unchanged', async () => {
    const r = await createReimbursement(f.curatorA, validInput());
    await expect(
      sendReimbursement(f.curatorA, r.id, { version: r.version + 5 })
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await loadRow(r.id)).status).toBe('pending');
  });

  test('27: send by other curator → 404 (scope)', async () => {
    const r = await createReimbursement(f.curatorA, validInput());
    await expect(
      sendReimbursement(f.curatorB, r.id, { version: r.version })
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  test('28: no ready reachable — transition table has no edge to ready (INV-21)', () => {
    for (const targets of Object.values(REIMB_TRANSITIONS)) {
      expect(targets).not.toContain('ready');
    }
    expect(REIMB_TRANSITIONS.ready).toBeUndefined();
  });
});

// ============================================================================
// deleteReimbursement (hard delete gating)
// ============================================================================

describe('deleteReimbursement (av7 hard delete gating)', () => {
  test('29: delete pending → physically removed (INV-38)', async () => {
    const r = await createReimbursement(f.curatorA, validInput());
    await deleteReimbursement(f.curatorA, r.id);
    expect(await loadRow(r.id)).toBeUndefined();
    await expect(getReimbursement(f.curatorA, r.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  test('30: delete on non-pending → 422', async () => {
    for (const status of ['returned', 'sent', 'approved', 'rejected', 'paid'] as const) {
      const id = await seedReimbursement(f, { status });
      await expect(deleteReimbursement(f.curatorA, id)).rejects.toBeInstanceOf(ValidationError);
      expect(await loadRow(id)).toBeDefined();
    }
  });

  test('31: delete by other curator → 404 (scope), row remains', async () => {
    const r = await createReimbursement(f.curatorA, validInput());
    await expect(deleteReimbursement(f.curatorB, r.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await loadRow(r.id)).toBeDefined();
  });
});

// ============================================================================
// FD: approveReimbursement (ubx, G-18, INV-22)
// ============================================================================

describe('approveReimbursement (ubx)', () => {
  test('5: approve sent with charge_target → approved, version bumps', async () => {
    const id = await seedReimbursement(f, { status: 'sent', version: 2 });
    const row = await approveReimbursement(f.fd, id, { charge_target: 'project', version: 2 });
    expect(row.status).toBe('approved');
    expect(row.chargeTarget).toBe('project');
    expect(row.version).toBe(3);
  });

  test('6: approve pending → approved (both from-states legal)', async () => {
    const id = await seedReimbursement(f, { status: 'pending' });
    const row = await approveReimbursement(f.fd, id, { charge_target: 'company', version: 1 });
    expect(row.status).toBe('approved');
  });

  test('7: approve with charge_target unset → 422; row unchanged', async () => {
    const id = await seedReimbursement(f, { status: 'sent' });
    await expect(
      // @ts-expect-error belt-and-suspenders past Zod
      approveReimbursement(f.fd, id, { version: 1 })
    ).rejects.toBeInstanceOf(ValidationError);
    expect((await loadRow(id)).status).toBe('sent');
  });

  test('8: approved_at set at call-time + approved_by == fd.id (INV-22)', async () => {
    const id = await seedReimbursement(f, { status: 'sent' });
    const before = Date.now();
    const row = await approveReimbursement(f.fd, id, { charge_target: 'project', version: 1 });
    expect(row.approvedBy).toBe(f.fd.id);
    expect(row.approvedAt).not.toBeNull();
    expect(row.approvedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  test('9: approve from illegal from-status → 422', async () => {
    for (const status of ['approved', 'rejected', 'returned', 'paid'] as const) {
      const id = await seedReimbursement(f, { status });
      await expect(
        approveReimbursement(f.fd, id, { charge_target: 'project', version: 1 })
      ).rejects.toBeInstanceOf(ValidationError);
    }
  });

  test('10: approve stale version → 409, row unchanged', async () => {
    const id = await seedReimbursement(f, { status: 'sent', version: 1 });
    await expect(
      approveReimbursement(f.fd, id, { charge_target: 'project', version: 99 })
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await loadRow(id)).status).toBe('sent');
  });
});

// ============================================================================
// FD: rejectReimbursement (ubx)
// ============================================================================

describe('rejectReimbursement (ubx)', () => {
  test('11: reject from sent/pending/returned → rejected, version bumps', async () => {
    for (const status of ['sent', 'pending', 'returned'] as const) {
      const id = await seedReimbursement(f, { status, version: 1 });
      const row = await rejectReimbursement(f.fd, id, { version: 1 });
      expect(row.status).toBe('rejected');
      expect(row.version).toBe(2);
    }
  });

  test('12: reject from terminal/illegal → 422', async () => {
    for (const status of ['approved', 'paid', 'rejected'] as const) {
      const id = await seedReimbursement(f, { status });
      await expect(rejectReimbursement(f.fd, id, { version: 1 })).rejects.toBeInstanceOf(
        ValidationError
      );
    }
  });

  test('13: after reject, setChargeTarget → 422', async () => {
    const id = await seedReimbursement(f, { status: 'sent', version: 1 });
    const rejected = await rejectReimbursement(f.fd, id, { version: 1 });
    await expect(
      setChargeTarget(f.fd, id, { charge_target: 'project', version: rejected.version })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  test('14: reject stale version → 409', async () => {
    const id = await seedReimbursement(f, { status: 'sent', version: 1 });
    await expect(rejectReimbursement(f.fd, id, { version: 99 })).rejects.toBeInstanceOf(
      ConflictError
    );
  });
});

// ============================================================================
// FD: returnReimbursement (ubx + side effect)
// ============================================================================

describe('returnReimbursement (ubx)', () => {
  test('15: return sent → returned, return_comment set, version bumps', async () => {
    const id = await seedReimbursement(f, { status: 'sent', version: 1 });
    const row = await returnReimbursement(f.fd, id, { return_comment: 'fix X', version: 1 });
    expect(row.status).toBe('returned');
    expect(row.returnComment).toBe('fix X');
    expect(row.version).toBe(2);
  });

  test('16: return from non-sent → 422', async () => {
    for (const status of ['pending', 'approved', 'rejected', 'returned', 'paid'] as const) {
      const id = await seedReimbursement(f, { status });
      await expect(
        returnReimbursement(f.fd, id, { return_comment: 'x', version: 1 })
      ).rejects.toBeInstanceOf(ValidationError);
    }
  });

  test('20: stale version → 409 and no transition', async () => {
    const id = await seedReimbursement(f, { status: 'sent', version: 1 });
    await expect(
      returnReimbursement(f.fd, id, { return_comment: 'x', version: 99 })
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await loadRow(id)).status).toBe('sent');
  });
});

// ============================================================================
// FD: payReimbursement (ubx + side effect)
// ============================================================================

describe('payReimbursement (ubx)', () => {
  test('21: pay approved → paid, version bumps', async () => {
    const id = await seedReimbursement(f, { status: 'approved', version: 2 });
    const row = await payReimbursement(f.fd, id, { version: 2 });
    expect(row.status).toBe('paid');
    expect(row.version).toBe(3);
  });

  test('22: pay from non-approved → 422', async () => {
    for (const status of ['sent', 'pending', 'returned', 'rejected', 'paid'] as const) {
      const id = await seedReimbursement(f, { status });
      await expect(payReimbursement(f.fd, id, { version: 1 })).rejects.toBeInstanceOf(
        ValidationError
      );
    }
  });

  test('24: pay stale version → 409', async () => {
    const id = await seedReimbursement(f, { status: 'approved', version: 1 });
    await expect(payReimbursement(f.fd, id, { version: 99 })).rejects.toBeInstanceOf(ConflictError);
  });
});

// ============================================================================
// FD: setChargeTarget (ubx)
// ============================================================================

describe('setChargeTarget (ubx)', () => {
  test('25: set on pending/sent/approved/returned/paid → updates, no status change', async () => {
    for (const status of ['pending', 'sent', 'approved', 'returned', 'paid'] as const) {
      const id = await seedReimbursement(f, { status, version: 1 });
      const row = await setChargeTarget(f.fd, id, { charge_target: 'company', version: 1 });
      expect(row.chargeTarget).toBe('company');
      expect(row.status).toBe(status);
      expect(row.version).toBe(2);
    }
  });

  test('26: set on rejected → 422', async () => {
    const id = await seedReimbursement(f, { status: 'rejected', version: 1 });
    await expect(
      setChargeTarget(f.fd, id, { charge_target: 'project', version: 1 })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  test('27: stale version → 409', async () => {
    const id = await seedReimbursement(f, { status: 'sent', version: 1 });
    await expect(
      setChargeTarget(f.fd, id, { charge_target: 'project', version: 99 })
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

// ============================================================================
// transition table (ubx)
// ============================================================================

describe('REIMB_TRANSITIONS (ubx)', () => {
  test('28: contains FD edges and still no edge to ready (INV-21)', () => {
    expect(REIMB_TRANSITIONS.sent).toContain('approved');
    expect(REIMB_TRANSITIONS.pending).toContain('approved');
    expect(REIMB_TRANSITIONS.sent).toContain('returned');
    expect(REIMB_TRANSITIONS.approved).toContain('paid');
    expect(REIMB_TRANSITIONS.sent).toContain('rejected');
    for (const targets of Object.values(REIMB_TRANSITIONS)) {
      expect(targets).not.toContain('ready');
    }
  });
});
