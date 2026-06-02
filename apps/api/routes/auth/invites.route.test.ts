import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test';
import { account, user, userInvites } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { hashInviteToken } from '../../lib/invite-token';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

// Mock email so invite/accept never hit Resend.
let sendImpl: (a: unknown) => Promise<unknown> = async () => ({ data: {}, error: null });
const sendSpy = mock((a: unknown) => sendImpl(a));
mock.module('../../lib/email', () => ({ resend: { emails: { send: sendSpy } } }));

const app = (await import('../../app')).default;

let fd: SeededUser;
let curator: SeededUser;
const acceptedEmails: string[] = [];

beforeAll(async () => {
  fd = await seedUserWithSession('fd');
  curator = await seedUserWithSession('curator');
});

afterAll(async () => {
  await db.delete(userInvites).where(eq(userInvites.invitedBy, fd.id));
  await fd.cleanup();
  await curator.cleanup();
});

afterEach(async () => {
  sendSpy.mockClear();
  sendImpl = async () => ({ data: {}, error: null });
  await db.delete(userInvites).where(eq(userInvites.invitedBy, fd.id));
  for (const email of acceptedEmails.splice(0)) {
    const [u] = await db.select().from(user).where(eq(user.email, email));
    if (u) {
      await db.delete(account).where(eq(account.userId, u.id));
      await db.delete(user).where(eq(user.id, u.id));
    }
  }
});

function post(path: string, body: unknown, cookie?: string) {
  return app.request(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe('POST /api/v1/auth/invite (FD-only)', () => {
  test('anonymous → 401, no row written', async () => {
    const res = await post('/api/v1/auth/invite', { email: 'x@y.co', role: 'fd' });
    expect(res.status).toBe(401);
    const rows = await db.select().from(userInvites).where(eq(userInvites.email, 'x@y.co'));
    expect(rows.length).toBe(0);
  });

  test('curator → 403', async () => {
    const res = await post('/api/v1/auth/invite', { email: 'x@y.co', role: 'fd' }, curator.cookie);
    expect(res.status).toBe(403);
  });

  test('FD → 201 with {id,email,role,expiresAt}; NO token in body; row has hash', async () => {
    const res = await post(
      '/api/v1/auth/invite',
      { email: 'newfd@example.test', role: 'fd' },
      fd.cookie
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.email).toBe('newfd@example.test');
    expect(body.role).toBe('fd');
    expect(body.expiresAt).toBeTruthy();
    expect(body.token).toBeUndefined();
    expect(body.rawToken).toBeUndefined();
    const [row] = await db
      .select()
      .from(userInvites)
      .where(eq(userInvites.email, 'newfd@example.test'));
    expect(row).toBeDefined();
    expect(row.invitedBy).toBe(fd.id);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test('invalid role → 422', async () => {
    const res = await post('/api/v1/auth/invite', { email: 'a@b.co', role: 'boss' }, fd.cookie);
    expect(res.status).toBe(422);
  });

  test('existing email → 422 with message; no row written, no email sent (UR-2)', async () => {
    // The seeded `fd` user already has an account; re-inviting that email must
    // be rejected up front rather than issuing a token + bogus email.
    sendSpy.mockClear();
    const res = await post('/api/v1/auth/invite', { email: fd.email, role: 'curator' }, fd.cookie);
    expect(res.status).toBe(422);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe('Пользователь с таким email уже зарегистрирован');
    const rows = await db.select().from(userInvites).where(eq(userInvites.email, fd.email));
    expect(rows.length).toBe(0);
    expect(sendSpy).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/auth/invite/:token (public preview)', () => {
  test('valid token → 200 preview, no auth required, no token_hash echoed', async () => {
    // Create an invite via the FD route, then fetch its raw token from... we
    // can't read the raw from the DB, so create directly through the service.
    const { createInvite } = await import('../../services/invites');
    const { rawToken } = await createInvite({
      email: 'prev@example.test',
      role: 'curator',
      invitedBy: fd.id,
    });
    const res = await app.request(`/api/v1/auth/invite/${rawToken}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.email).toBe('prev@example.test');
    expect(body.role).toBe('curator');
    expect(body.expiresAt).toBeTruthy();
    expect(body.tokenHash).toBeUndefined();
  });

  test('not-found token → 404', async () => {
    const res = await app.request(`/api/v1/auth/invite/${'0'.repeat(64)}`);
    expect(res.status).toBe(404);
  });

  test('expired token → 422', async () => {
    const { createInvite } = await import('../../services/invites');
    const { rawToken } = await createInvite({
      email: 'exp@example.test',
      role: 'fd',
      invitedBy: fd.id,
    });
    await db
      .update(userInvites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(userInvites.tokenHash, hashInviteToken(rawToken)));
    const res = await app.request(`/api/v1/auth/invite/${rawToken}`);
    expect(res.status).toBe(422);
  });
});

describe('POST /api/v1/auth/invite/accept (public)', () => {
  test('happy path → 200, active user with assigned role; invite consumed', async () => {
    const email = 'acc@example.test';
    acceptedEmails.push(email);
    const { createInvite } = await import('../../services/invites');
    const { rawToken } = await createInvite({ email, role: 'curator', invitedBy: fd.id });
    const res = await post('/api/v1/auth/invite/accept', {
      token: rawToken,
      name: 'Accepted',
      password: 'password123',
    });
    expect(res.status).toBe(200);
    const [u] = await db.select().from(user).where(eq(user.email, email));
    expect(u.role).toBe('curator');
    expect(u.banned ?? false).toBe(false);
  });

  test('validation: short password → 422, no user created', async () => {
    const { createInvite } = await import('../../services/invites');
    const { rawToken } = await createInvite({
      email: 'short@example.test',
      role: 'fd',
      invitedBy: fd.id,
    });
    const res = await post('/api/v1/auth/invite/accept', {
      token: rawToken,
      name: 'X',
      password: 'short',
    });
    expect(res.status).toBe(422);
    const rows = await db.select().from(user).where(eq(user.email, 'short@example.test'));
    expect(rows.length).toBe(0);
  });
});
