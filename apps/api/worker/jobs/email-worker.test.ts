import { afterEach, describe, expect, mock, test } from 'bun:test';
import { notifications } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';

/**
 * Email worker loop (payroll-e9r Test list G / payroll-52k). The job is a thin
 * host over the existing notifications service (`processEmailQueue` /
 * `purgeOldNotifications`) — the durable queue + retry + best-effort policy live
 * there (and are tested in services/notifications.test.ts). Here we prove the
 * worker tick drains a pending row and NEVER throws on a send failure.
 */

let sendImpl: (arg: unknown) => Promise<unknown> = async () => ({ data: {}, error: null });
const sendSpy = mock((arg: unknown) => sendImpl(arg));
mock.module('../../lib/email', () => ({ resend: { emails: { send: sendSpy } } }));

const { createNotification } = await import('../../services/notifications');
const { runEmailWorker } = await import('./email-worker');

const ids: string[] = [];
afterEach(async () => {
  if (ids.length) await db.delete(notifications).where(inArray(notifications.id, ids.splice(0)));
  sendSpy.mockClear();
  sendImpl = async () => ({ data: {}, error: null });
});

async function row(id: string) {
  const [r] = await db.select().from(notifications).where(eq(notifications.id, id));
  return r;
}

describe('runEmailWorker (G)', () => {
  test('G33: drains a pending row → sent', async () => {
    const { id } = await createNotification(db, {
      type: 'cbr_fetch_failed',
      message: 'm',
      forRole: 'fd',
      createdBy: null,
      email: { to: 'fd@e.x', subject: 'S', html: 'H', text: 'T' },
    });
    ids.push(id);
    await runEmailWorker(new Date());
    expect((await row(id)).emailStatus).toBe('sent');
  });

  test('G35/G36: send failure → row marked failed, worker resolves (no throw, no rollback)', async () => {
    sendImpl = async () => {
      throw new Error('smtp down');
    };
    const { id } = await createNotification(db, {
      type: 'cbr_fetch_failed',
      message: 'm',
      forRole: 'fd',
      createdBy: null,
      email: { to: 'fd@e.x', subject: 'S', html: 'H', text: 'T' },
    });
    ids.push(id);
    await runEmailWorker(new Date()); // must resolve
    const r = await row(id);
    expect(r).toBeDefined(); // not rolled back
    expect(r.emailStatus).toBe('failed');
  });

  test('G38: a sent row is skipped (not re-sent)', async () => {
    const { id } = await createNotification(db, {
      type: 'invite',
      message: 'm',
      forRole: 'fd',
      createdBy: null,
      email: { to: 'a@b.c', subject: 'S', html: 'H', text: 'T' },
    });
    ids.push(id);
    await db.update(notifications).set({ emailStatus: 'sent' }).where(eq(notifications.id, id));
    sendSpy.mockClear();
    await runEmailWorker(new Date());
    expect(sendSpy).toHaveBeenCalledTimes(0);
  });
});
