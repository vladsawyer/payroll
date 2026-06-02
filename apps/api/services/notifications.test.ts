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

const {
  createNotification,
  dispatchEmailNow,
  nextBackoffDelayMs,
  processEmailQueue,
  purgeOldNotifications,
} = await import('./notifications');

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
