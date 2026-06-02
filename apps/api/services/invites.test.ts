import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { account, user, userInvites } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import { hashInviteToken } from '../lib/invite-token';
import { NotFoundError, ValidationError } from '../lib/errors';

// Mock email so accept/create never hits Resend; capture createNotification.
let sendImpl: (a: unknown) => Promise<unknown> = async () => ({ data: {}, error: null });
const sendSpy = mock((a: unknown) => sendImpl(a));
mock.module('../lib/email', () => ({ resend: { emails: { send: sendSpy } } }));

const { createInvite, previewInvite, acceptInvite } = await import('./invites');

const cleanupUserIds: string[] = [];
const cleanupEmails: string[] = [];
let fdId: string;

async function ensureFd(): Promise<string> {
  const email = 'invite-svc-fd@example.test';
  const [existing] = await db.select().from(user).where(eq(user.email, email));
  if (existing) return existing.id;
  const id = crypto.randomUUID();
  await db.insert(user).values({ id, name: 'FD', email, emailVerified: true, role: 'fd' });
  return id;
}

beforeEach(async () => {
  sendSpy.mockClear();
  sendImpl = async () => ({ data: {}, error: null });
  fdId = await ensureFd();
  await db.delete(userInvites).where(eq(userInvites.invitedBy, fdId));
});

afterEach(async () => {
  await db.delete(userInvites).where(eq(userInvites.invitedBy, fdId));
  for (const email of cleanupEmails.splice(0)) {
    const [u] = await db.select().from(user).where(eq(user.email, email));
    if (u) {
      await db.delete(account).where(eq(account.userId, u.id));
      await db.delete(user).where(eq(user.id, u.id));
    }
  }
  if (cleanupUserIds.length) {
    await db.delete(account).where(inArray(account.userId, cleanupUserIds));
    await db.delete(user).where(inArray(user.id, cleanupUserIds.splice(0)));
  }
});

describe('createInvite', () => {
  test('inserts a row with token_hash (not the raw), expires ~7d, no accepted_at', async () => {
    const { rawToken } = await createInvite({
      email: 'inv1@example.test',
      role: 'fd',
      invitedBy: fdId,
    });
    expect(rawToken).toMatch(/^[0-9a-f]{64}$/);
    const [row] = await db
      .select()
      .from(userInvites)
      .where(eq(userInvites.tokenHash, hashInviteToken(rawToken)));
    expect(row).toBeDefined();
    expect(row.tokenHash).not.toBe(rawToken); // stored hash != raw
    expect(row.email).toBe('inv1@example.test');
    expect(row.role).toBe('fd');
    expect(row.invitedBy).toBe(fdId);
    expect(row.acceptedAt).toBeNull();
    const days = (row.expiresAt.getTime() - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
  });

  test('existing email → ValidationError (422); no invite row, no email (UR-2)', async () => {
    const email = 'already-registered@example.test';
    cleanupEmails.push(email);
    const uid = crypto.randomUUID();
    await db.insert(user).values({ id: uid, name: 'Dup', email, emailVerified: true, role: 'fd' });
    sendSpy.mockClear();
    await expect(createInvite({ email, role: 'curator', invitedBy: fdId })).rejects.toBeInstanceOf(
      ValidationError
    );
    await expect(createInvite({ email, role: 'curator', invitedBy: fdId })).rejects.toThrow(
      'Пользователь с таким email уже зарегистрирован'
    );
    const rows = await db.select().from(userInvites).where(eq(userInvites.email, email));
    expect(rows.length).toBe(0);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  test('FD may assign any of curator|fd|docrole (G-05)', async () => {
    for (const role of ['curator', 'fd', 'docrole'] as const) {
      const { rawToken } = await createInvite({
        email: `inv-${role}@example.test`,
        role,
        invitedBy: fdId,
      });
      const [row] = await db
        .select()
        .from(userInvites)
        .where(eq(userInvites.tokenHash, hashInviteToken(rawToken)));
      expect(row.role).toBe(role);
    }
  });
});

describe('previewInvite', () => {
  test('valid token → preview { email, role, expiresAt }', async () => {
    const { rawToken } = await createInvite({
      email: 'prev@example.test',
      role: 'curator',
      invitedBy: fdId,
    });
    const p = await previewInvite(rawToken);
    expect(p.email).toBe('prev@example.test');
    expect(p.role).toBe('curator');
    expect(typeof p.expiresAt).toBe('string');
  });

  test('not-found token → NotFoundError (404)', async () => {
    await expect(previewInvite('0'.repeat(64))).rejects.toBeInstanceOf(NotFoundError);
  });

  test('expired token → ValidationError (422)', async () => {
    const { rawToken } = await createInvite({
      email: 'exp@example.test',
      role: 'fd',
      invitedBy: fdId,
    });
    await db
      .update(userInvites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(userInvites.tokenHash, hashInviteToken(rawToken)));
    await expect(previewInvite(rawToken)).rejects.toBeInstanceOf(ValidationError);
  });

  test('used token → ValidationError (422)', async () => {
    const { rawToken } = await createInvite({
      email: 'used@example.test',
      role: 'fd',
      invitedBy: fdId,
    });
    await db
      .update(userInvites)
      .set({ acceptedAt: new Date() })
      .where(eq(userInvites.tokenHash, hashInviteToken(rawToken)));
    await expect(previewInvite(rawToken)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('acceptInvite', () => {
  test('creates an active user with the assigned role; marks invite used', async () => {
    const email = 'accept-ok@example.test';
    cleanupEmails.push(email);
    const { rawToken } = await createInvite({ email, role: 'curator', invitedBy: fdId });
    const res = await acceptInvite({ rawToken, name: 'New One', password: 'password123' });
    expect(res.userId).toBeTruthy();
    const [u] = await db.select().from(user).where(eq(user.email, email));
    expect(u).toBeDefined();
    expect(u.role).toBe('curator');
    expect(u.banned ?? false).toBe(false); // active
    expect(u.name).toBe('New One');
    const [inv] = await db
      .select()
      .from(userInvites)
      .where(eq(userInvites.tokenHash, hashInviteToken(rawToken)));
    expect(inv.acceptedAt).not.toBeNull();
    expect(inv.acceptedUserId).toBe(u.id);
  });

  test('email is server-bound (client cannot change it)', async () => {
    const email = 'bound@example.test';
    cleanupEmails.push(email);
    const { rawToken } = await createInvite({ email, role: 'docrole', invitedBy: fdId });
    await acceptInvite({ rawToken, name: 'B', password: 'password123' });
    const [u] = await db.select().from(user).where(eq(user.email, email));
    expect(u.email).toBe(email);
  });

  test('expired token rejected (422); no user created', async () => {
    const email = 'accept-exp@example.test';
    const { rawToken } = await createInvite({ email, role: 'fd', invitedBy: fdId });
    await db
      .update(userInvites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(userInvites.tokenHash, hashInviteToken(rawToken)));
    await expect(
      acceptInvite({ rawToken, name: 'X', password: 'password123' })
    ).rejects.toBeInstanceOf(ValidationError);
    const rows = await db.select().from(user).where(eq(user.email, email));
    expect(rows.length).toBe(0);
  });

  test('single-use: second accept rejected (422); exactly one user', async () => {
    const email = 'accept-twice@example.test';
    cleanupEmails.push(email);
    const { rawToken } = await createInvite({ email, role: 'fd', invitedBy: fdId });
    await acceptInvite({ rawToken, name: 'First', password: 'password123' });
    await expect(
      acceptInvite({ rawToken, name: 'Second', password: 'password123' })
    ).rejects.toBeInstanceOf(ValidationError);
    const rows = await db.select().from(user).where(eq(user.email, email));
    expect(rows.length).toBe(1);
  });
});
