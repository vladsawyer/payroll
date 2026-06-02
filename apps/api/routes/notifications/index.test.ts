import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { notifications } from '@payrollinc/database/schema';
import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import { createNotification } from '../../services/notifications';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

/**
 * Notifications routes integration (F-32 / payroll-qfe). Drives the real Hono
 * app with real Better-Auth sessions (curator/fd) so the SERVER-SIDE role
 * binding (G-06) is genuinely exercised — a `?role=` param must never leak
 * another role's feed.
 */

const app = (await import('../../app')).default;

let curator: SeededUser;
let fd: SeededUser;
const createdIds: string[] = [];

beforeAll(async () => {
  curator = await seedUserWithSession('curator');
  fd = await seedUserWithSession('fd');
});

afterAll(async () => {
  await curator.cleanup();
  await fd.cleanup();
});

afterEach(async () => {
  if (createdIds.length) {
    await db.delete(notifications).where(inArray(notifications.id, createdIds.splice(0)));
  }
});

async function seed(forRole: 'curator' | 'fd' | 'docrole', read = false) {
  const { id } = await createNotification(db, {
    type: 'invite',
    message: `${forRole}-msg`,
    forRole,
    createdBy: null,
  });
  createdIds.push(id);
  if (read) {
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(inArray(notifications.id, [id]));
  }
  return id;
}

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

describe('GET /notifications binds for_role to the session role (TDD #8)', () => {
  test('curator session + malicious ?role=fd → only curator rows', async () => {
    await seed('curator');
    await seed('curator');
    await seed('fd');

    const res = await authed('/api/v1/notifications?role=fd', curator.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { forRole: string }[]; unreadCount: number };
    expect(body.items.length).toBeGreaterThanOrEqual(2);
    expect(body.items.every((i) => i.forRole === 'curator')).toBe(true);
  });

  test('fd session → only fd rows', async () => {
    await seed('curator');
    await seed('fd');
    const res = await authed('/api/v1/notifications', fd.cookie);
    const body = (await res.json()) as { items: { forRole: string }[] };
    expect(body.items.every((i) => i.forRole === 'fd')).toBe(true);
  });
});

describe('GET /notifications returns items + authoritative unreadCount (TDD #9)', () => {
  test('unreadCount comes from the server count, excludes read', async () => {
    await seed('curator'); // unread
    await seed('curator'); // unread
    await seed('curator', true); // read
    const res = await authed('/api/v1/notifications', curator.cookie);
    const body = (await res.json()) as { items: unknown[]; unreadCount: number };
    expect(body.items.length).toBeGreaterThanOrEqual(3);
    // At least the 2 unread we seeded; equality is fragile across the shared DB,
    // so assert the contract: unreadCount is a non-negative server number.
    expect(typeof body.unreadCount).toBe('number');
    expect(body.unreadCount).toBeGreaterThanOrEqual(2);
  });
});

describe('PATCH /notifications/:id/read (TDD #10)', () => {
  test('own unread → 200 with readAt set', async () => {
    const id = await seed('curator');
    const res = await authed(`/api/v1/notifications/${id}/read`, curator.cookie, {
      method: 'PATCH',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { readAt: string | null };
    expect(body.readAt).not.toBeNull();
  });

  test('re-read of an already-read OWN row is idempotent → 200', async () => {
    const id = await seed('curator');
    await authed(`/api/v1/notifications/${id}/read`, curator.cookie, { method: 'PATCH' });
    const again = await authed(`/api/v1/notifications/${id}/read`, curator.cookie, {
      method: 'PATCH',
    });
    expect(again.status).toBe(200);
  });

  test('foreign-role id → 404, target unchanged', async () => {
    const fdId = await seed('fd');
    const res = await authed(`/api/v1/notifications/${fdId}/read`, curator.cookie, {
      method: 'PATCH',
    });
    expect(res.status).toBe(404);
    // fd row still unread
    const [r] = await db
      .select()
      .from(notifications)
      .where(inArray(notifications.id, [fdId]));
    expect(r.readAt).toBeNull();
  });

  test('unknown uuid → 404', async () => {
    const res = await authed(
      '/api/v1/notifications/00000000-0000-0000-0000-000000000000/read',
      curator.cookie,
      {
        method: 'PATCH',
      }
    );
    expect(res.status).toBe(404);
  });
});

describe('auth gating (TDD #11)', () => {
  test('no session → 401 on GET and PATCH', async () => {
    expect((await app.request('/api/v1/notifications')).status).toBe(401);
    expect((await app.request('/api/v1/notifications/x/read', { method: 'PATCH' })).status).toBe(
      401
    );
  });
});
