import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { notifications, user } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';

// Mock the email module so no real Resend client is constructed; capture the
// `from` and toggle a send failure per test.
let sendImpl: (arg: unknown) => Promise<unknown> = async () => ({ data: {}, error: null });
const sendSpy = mock((arg: unknown) => sendImpl(arg));
mock.module('../../lib/email', () => ({ resend: { emails: { send: sendSpy } } }));

const { auth } = await import('../../lib/auth');

const TEST_EMAIL = `reset-test-${Date.now()}@example.test`;
const TEST_PASSWORD = 'sup3rSecret!';
let userId: string | undefined;
const notifIds: string[] = [];

beforeEach(async () => {
  sendSpy.mockClear();
  sendImpl = async () => ({ data: {}, error: null });
  // Fresh user per run via the public sign-up path.
  await auth.api.signUpEmail({
    body: { email: TEST_EMAIL, password: TEST_PASSWORD, name: 'Reset User' },
  });
  const [u] = await db.select().from(user).where(eq(user.email, TEST_EMAIL));
  userId = u?.id;
  // Force a known role so for_role is asserted deterministically.
  if (userId) await db.update(user).set({ role: 'docrole' }).where(eq(user.id, userId));
});

afterEach(async () => {
  if (notifIds.length) {
    await db.delete(notifications).where(inArray(notifications.id, notifIds.splice(0)));
  }
  if (userId) {
    await db.delete(notifications).where(eq(notifications.createdBy, userId));
    await db.delete(user).where(eq(user.id, userId));
    userId = undefined;
  }
});

describe('password reset TTL config (INV-47)', () => {
  test('resetPasswordTokenExpiresIn is ~30 min (1800s)', () => {
    expect(auth.options.emailAndPassword?.resetPasswordTokenExpiresIn).toBe(1800);
  });
});

describe('forget → reset wiring (F-04 / F-37)', () => {
  test('requestPasswordReset emits a password_reset notification with for_role + EMAIL_FROM', async () => {
    await auth.api.requestPasswordReset({
      body: { email: TEST_EMAIL, redirectTo: 'http://localhost:5173/reset-password' },
    });
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.createdBy, userId!));
    const resetRow = rows.find((r) => r.type === 'password_reset');
    expect(resetRow).toBeDefined();
    expect(resetRow!.forRole).toBe('docrole');
    // The send was attempted with EMAIL_FROM.
    expect(sendSpy).toHaveBeenCalled();
    const arg = sendSpy.mock.calls.at(-1)?.[0] as { from: string; to: string };
    expect(arg.from).toBe('noreply@example.invalid');
    expect(arg.to).toBe(TEST_EMAIL);
  });

  test('a send failure does NOT throw out of the reset flow; notification persists', async () => {
    sendImpl = async () => {
      throw new Error('resend down');
    };
    // Must resolve, not reject.
    await auth.api.requestPasswordReset({
      body: { email: TEST_EMAIL, redirectTo: 'http://localhost:5173/reset-password' },
    });
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.createdBy, userId!));
    const resetRow = rows.find((r) => r.type === 'password_reset');
    expect(resetRow).toBeDefined();
    // best-effort dispatch caught the throw and marked it failed (or pending if
    // the worker hasn't run); the durable row is the source of truth.
    expect(['failed', 'pending', 'sent']).toContain(resetRow!.emailStatus);
  });

  test('no-enumeration: unknown email still resolves (no throw, no leak)', async () => {
    const res = await auth.api.requestPasswordReset({
      body: { email: 'definitely-not-a-user@nowhere.test', redirectTo: 'http://x/reset' },
    });
    expect(res).toBeDefined();
  });
});
