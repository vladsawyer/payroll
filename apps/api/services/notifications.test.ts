import { afterEach, describe, expect, mock, test } from 'bun:test';
import { notifications } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../db';

// The `resend` proxy throws when RESEND_API_KEY is unset, so stubbing via
// spyOn(resend.emails,'send') would trip the proxy. Instead, mock the email
// module so `resend.emails.send` is a controllable spy that never constructs a
// real client. `sendImpl` is swapped per test.
let sendImpl: (arg: unknown) => Promise<unknown> = async () => ({ data: {}, error: null });
const sendSpy = mock((arg: unknown) => sendImpl(arg));
mock.module('../lib/email', () => ({
  resend: { emails: { send: sendSpy } },
}));

const notificationsModule = await import('./notifications');
const {
  buildNotificationFor,
  countUnreadForRole,
  createNotification,
  dispatchEmailNow,
  getForRole,
  listForRole,
  markRead,
  nextBackoffDelayMs,
  processEmailQueue,
  purgeOldNotifications,
} = notificationsModule;

const createdIds: string[] = [];

afterEach(async () => {
  if (createdIds.length) {
    await db.delete(notifications).where(inArray(notifications.id, createdIds.splice(0)));
  }
  sendSpy.mockClear();
  sendImpl = async () => ({ data: {}, error: null });
});

async function row(id: string) {
  const [r] = await db.select().from(notifications).where(eq(notifications.id, id));
  return r;
}

function stubSend(impl: () => Promise<unknown>) {
  sendImpl = impl;
  return sendSpy;
}

describe('createNotification', () => {
  test('no email → email_status=none, no payload, attempts 0', async () => {
    const { id } = await createNotification(db, {
      type: 'invite',
      message: 'hi',
      forRole: 'curator',
      createdBy: null,
    });
    createdIds.push(id);
    const r = await row(id);
    expect(r.emailStatus).toBe('none');
    expect(r.emailTo).toBeNull();
    expect(r.emailPayload).toBeNull();
    expect(r.emailAttempts).toBe(0);
  });

  test('with email → email_status=pending, payload captured', async () => {
    const payload = { subject: 'S', html: '<b>H</b>', text: 'T' };
    const { id } = await createNotification(db, {
      type: 'invite',
      message: 'hi',
      forRole: 'fd',
      createdBy: null,
      email: { to: 'a@b.c', ...payload },
    });
    createdIds.push(id);
    const r = await row(id);
    expect(r.emailStatus).toBe('pending');
    expect(r.emailTo).toBe('a@b.c');
    expect(r.emailPayload).toEqual(payload);
    expect(r.emailAttempts).toBe(0);
  });
});

describe('dispatchEmailNow', () => {
  test('success → sent, attempts 1, from = EMAIL_FROM', async () => {
    const send = stubSend(async () => ({ data: { id: 'x' }, error: null }));
    const { id } = await createNotification(db, {
      type: 'password_reset',
      message: 'm',
      forRole: 'docrole',
      createdBy: null,
      email: { to: 'u@e.x', subject: 'S', html: 'H', text: 'T' },
    });
    createdIds.push(id);
    await dispatchEmailNow(id);
    const r = await row(id);
    expect(r.emailStatus).toBe('sent');
    expect(r.emailAttempts).toBe(1);
    expect(r.emailLastError).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    const arg = send.mock.calls[0][0] as { from: string; to: string };
    expect(arg.from).toBe('noreply@example.invalid');
    expect(arg.to).toBe('u@e.x');
  });

  test('failure → failed, attempts++, next-attempt scheduled, never throws', async () => {
    stubSend(async () => {
      throw new Error('boom');
    });
    const { id } = await createNotification(db, {
      type: 'password_reset',
      message: 'm',
      forRole: 'fd',
      createdBy: null,
      email: { to: 'u@e.x', subject: 'S', html: 'H', text: 'T' },
    });
    createdIds.push(id);
    await dispatchEmailNow(id); // must resolve, not throw
    const r = await row(id);
    expect(r.emailStatus).toBe('failed');
    expect(r.emailAttempts).toBe(1);
    expect(r.emailLastError).toContain('boom');
    expect(r.emailNextAttemptAt).not.toBeNull();
    expect(r.emailNextAttemptAt!.getTime()).toBeGreaterThan(Date.now());
  });

  test('absent RESEND key → loud logged failed, not a crash', async () => {
    // The lazy resend proxy throws when RESEND_API_KEY is unset; here we simulate
    // that by making send throw the same shape.
    stubSend(async () => {
      throw new Error('RESEND_API_KEY is not configured — set it to send transactional emails.');
    });
    const { id } = await createNotification(db, {
      type: 'invite',
      message: 'm',
      forRole: 'fd',
      createdBy: null,
      email: { to: 'u@e.x', subject: 'S', html: 'H', text: 'T' },
    });
    createdIds.push(id);
    await dispatchEmailNow(id);
    const r = await row(id);
    expect(r.emailStatus).toBe('failed');
    expect(r.emailLastError).toContain('RESEND_API_KEY');
  });
});

describe('nextBackoffDelayMs', () => {
  test('monotonic increasing across attempts', () => {
    const d0 = nextBackoffDelayMs(0);
    const d1 = nextBackoffDelayMs(1);
    const d2 = nextBackoffDelayMs(2);
    expect(d0).toBeLessThan(d1);
    expect(d1).toBeLessThan(d2);
    // within base*4^n*(1±jitter); base=1000, jitter band keeps it positive
    expect(d0).toBeGreaterThan(0);
  });
});

describe('processEmailQueue', () => {
  test('after 3rd attempt the row is terminal failed and no longer polled', async () => {
    stubSend(async () => {
      throw new Error('still down');
    });
    const { id } = await createNotification(db, {
      type: 'invite',
      message: 'm',
      forRole: 'fd',
      createdBy: null,
      email: { to: 'u@e.x', subject: 'S', html: 'H', text: 'T' },
    });
    createdIds.push(id);
    // Force the row to attempts=2, due now, failed.
    await db
      .update(notifications)
      .set({ emailStatus: 'failed', emailAttempts: 2, emailNextAttemptAt: new Date(0) })
      .where(eq(notifications.id, id));
    const attempted = await processEmailQueue(new Date());
    expect(attempted).toBeGreaterThanOrEqual(1);
    const r = await row(id);
    expect(r.emailAttempts).toBe(3);
    expect(r.emailStatus).toBe('failed');
    // Next tick must NOT select it (attempts >= 3).
    await db
      .update(notifications)
      .set({ emailNextAttemptAt: new Date(0) })
      .where(eq(notifications.id, id));
    const second = await processEmailQueue(new Date());
    const r2 = await row(id);
    expect(r2.emailAttempts).toBe(3); // unchanged → was not re-polled
    expect(second).toBeGreaterThanOrEqual(0);
  });
});

describe('purgeOldNotifications', () => {
  test('deletes rows older than 30 days, keeps recent', async () => {
    const old = await createNotification(db, {
      type: 'invite',
      message: 'old',
      forRole: 'fd',
      createdBy: null,
    });
    const recent = await createNotification(db, {
      type: 'invite',
      message: 'recent',
      forRole: 'fd',
      createdBy: null,
    });
    createdIds.push(recent.id); // old should be purged; track recent for cleanup
    const now = new Date();
    await db
      .update(notifications)
      .set({ createdAt: new Date(now.getTime() - 31 * 86400_000) })
      .where(eq(notifications.id, old.id));
    await db
      .update(notifications)
      .set({ createdAt: new Date(now.getTime() - 29 * 86400_000) })
      .where(eq(notifications.id, recent.id));
    const deleted = await purgeOldNotifications(now);
    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(await row(old.id)).toBeUndefined();
    expect(await row(recent.id)).toBeDefined();
  });
});

/* ============================================================================
 * Read / mark feed surface (F-32 / payroll-qfe). Append-only, role-scoped.
 * ==========================================================================*/

/** Seed an own-role notification and track it for cleanup. */
async function seedNotif(overrides: {
  forRole: 'curator' | 'fd' | 'docrole';
  message?: string;
  read?: boolean;
  createdAt?: Date;
}) {
  const { id } = await createNotification(db, {
    type: 'invite',
    message: overrides.message ?? 'msg',
    forRole: overrides.forRole,
    createdBy: null,
  });
  createdIds.push(id);
  const patch: Record<string, unknown> = {};
  if (overrides.read) patch.readAt = new Date();
  if (overrides.createdAt) patch.createdAt = overrides.createdAt;
  if (Object.keys(patch).length) {
    await db.update(notifications).set(patch).where(eq(notifications.id, id));
  }
  return id;
}

describe('append-only invariant (payroll-qfe TDD #2)', () => {
  test('service exposes read/mark but NO update/delete of type/message', () => {
    expect(typeof notificationsModule.listForRole).toBe('function');
    expect(typeof notificationsModule.countUnreadForRole).toBe('function');
    expect(typeof notificationsModule.markRead).toBe('function');
    // No surface that mutates type/message or hard-deletes outside purge.
    expect('updateNotification' in notificationsModule).toBe(false);
    expect('deleteNotification' in notificationsModule).toBe(false);
  });
});

describe('listForRole (payroll-qfe TDD #3,#4)', () => {
  test('returns only own-role rows, newest-first; never another role', async () => {
    const base = Date.now();
    await seedNotif({ forRole: 'curator', message: 'c1', createdAt: new Date(base - 3000) });
    await seedNotif({ forRole: 'curator', message: 'c2', createdAt: new Date(base - 2000) });
    await seedNotif({ forRole: 'curator', message: 'c3', createdAt: new Date(base - 1000) });
    await seedNotif({ forRole: 'fd', message: 'f1' });
    await seedNotif({ forRole: 'fd', message: 'f2' });

    const rows = await listForRole('curator', { limit: 50 });
    const mine = rows.filter((r) => ['c1', 'c2', 'c3'].includes(r.message));
    expect(mine).toHaveLength(3);
    expect(rows.every((r) => r.forRole === 'curator')).toBe(true);
    // Newest-first: c3 before c2 before c1 in the returned order.
    const idx = (m: string) => rows.findIndex((r) => r.message === m);
    expect(idx('c3')).toBeLessThan(idx('c2'));
    expect(idx('c2')).toBeLessThan(idx('c1'));
  });

  test('honors limit (cap)', async () => {
    const base = Date.now();
    for (let i = 0; i < 60; i++) {
      await seedNotif({
        forRole: 'docrole',
        message: `d${i}`,
        createdAt: new Date(base - i * 1000),
      });
    }
    const rows = await listForRole('docrole', { limit: 50 });
    // The capped page is exactly 50 even though 60 exist for this role.
    expect(rows.length).toBe(50);
  });
});

describe('countUnreadForRole (payroll-qfe TDD #5)', () => {
  test('counts only own-role unread (delta excludes read + other-role rows)', async () => {
    // Delta-based to be robust against any rows other suites leave in the shared
    // DB: the count must rise by exactly the 2 unread curator rows — not by the
    // read curator row, and not by the fd row.
    const before = await countUnreadForRole('curator');
    await seedNotif({ forRole: 'curator' }); // +1 unread
    await seedNotif({ forRole: 'curator' }); // +1 unread
    await seedNotif({ forRole: 'curator', read: true }); // +0 (read)
    await seedNotif({ forRole: 'fd' }); // +0 (other role)
    const after = await countUnreadForRole('curator');
    expect(after - before).toBe(2);
  });
});

describe('markRead (payroll-qfe TDD #6,#7)', () => {
  test('sets read_at once and is idempotent', async () => {
    const id = await seedNotif({ forRole: 'curator' });
    const first = await markRead(id, 'curator');
    expect(first).not.toBeNull();
    expect(first!.readAt).not.toBeNull();
    const firstAt = first!.readAt!.getTime();

    // Second call: already-read → 0 rows updated → null (no error, unchanged).
    const second = await markRead(id, 'curator');
    expect(second).toBeNull();
    const reread = await getForRole(id, 'curator');
    expect(reread!.readAt!.getTime()).toBe(firstAt);
  });

  test('cannot mark another role row (cross-role guard)', async () => {
    const fdId = await seedNotif({ forRole: 'fd' });
    const res = await markRead(fdId, 'curator');
    expect(res).toBeNull();
    const reread = await getForRole(fdId, 'fd');
    expect(reread!.readAt).toBeNull(); // fd row stays unread
  });

  test('non-existent id → null', async () => {
    expect(await markRead('does-not-exist', 'curator')).toBeNull();
  });
});

describe('buildNotificationFor (payroll-qfe TDD #12)', () => {
  test('maps the 5 events to for_role + email flag', () => {
    const edo = buildNotificationFor({ event: 'edo_signed' });
    expect(edo.forRole).toBe('fd');
    expect(edo.email).toBeDefined();
    expect(edo.message.length).toBeGreaterThan(0);

    const reimb = buildNotificationFor({ event: 'reimbursement_returned' });
    expect(reimb.forRole).toBe('curator');
    expect(reimb.email).toBeDefined();

    const paid = buildNotificationFor({ event: 'payment_paid' });
    expect(paid.forRole).toBe('curator');
    expect(paid.email).toBeUndefined(); // INV-45: in-app only

    const invite = buildNotificationFor({ event: 'invite', payload: { role: 'docrole' } });
    expect(invite.forRole).toBe('docrole'); // parameterized invited role
    expect(invite.email).toBeDefined();

    const reset = buildNotificationFor({ event: 'password_reset', payload: { role: 'fd' } });
    expect(reset.forRole).toBe('fd'); // requesting user role
    expect(reset.email).toBeDefined();
  });

  test('every message copy is non-empty Russian text', () => {
    const events = [
      buildNotificationFor({ event: 'edo_signed' }),
      buildNotificationFor({ event: 'reimbursement_returned' }),
      buildNotificationFor({ event: 'payment_paid' }),
      buildNotificationFor({ event: 'invite', payload: { role: 'curator' } }),
      buildNotificationFor({ event: 'password_reset', payload: { role: 'curator' } }),
    ];
    for (const e of events) {
      expect(e.message.trim().length).toBeGreaterThan(0);
    }
  });
});
