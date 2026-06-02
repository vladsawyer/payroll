import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { hc } from 'hono/client';
import app, { type ApiRoutes } from './app';
import { BANNED_USER_MESSAGE, auth } from './lib/auth';
import { CURATOR, FD, type TestUser } from './lib/test-helpers';

// Stub the single session seam app.ts reads: auth.api.getSession.
// Returns { user, session } for a logged-in user, or null for none/banned.
let getSession: ReturnType<typeof spyOn>;

function stubSession(user: TestUser | null) {
  getSession.mockResolvedValue(
    user === null ? null : { user, session: { id: 'sess', userId: user.id } }
  );
}

beforeEach(() => {
  getSession = spyOn(auth.api, 'getSession');
});

afterEach(() => {
  getSession.mockRestore();
});

describe('/api/v1 shell', () => {
  it('9. GET /api/v1/health → 200 { message }', async () => {
    stubSession(null);
    const res = await app.request('/api/v1/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: 'API is healthy' });
  });

  it('10. GET /api/health (old prefix) → no health JSON (move, not dual-mount)', async () => {
    stubSession(null);
    const res = await app.request('/api/health');
    // The old prefix is gone: it falls through to the SPA catch-all, NOT the
    // health route. The defining contract is that the health JSON is no longer
    // reachable at /api/health. (Catch-all may 500 in test env because the
    // static index.html isn't present; that is not a dual-mount.)
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('application/json')) {
      const body = await res.json().catch(() => null);
      expect(body).not.toEqual({ message: 'API is healthy' });
    } else {
      // Not JSON at all → definitely not the health route.
      expect(ct).not.toContain('application/json');
    }
  });

  it('11. auth handler reachable at /api/v1/auth/** (mount prefix moved)', async () => {
    stubSession(null);
    const res = await app.request('/api/v1/auth/ok', { method: 'GET' });
    // Better-Auth responds to /auth/ok with its own (non-404) handler output;
    // what matters is the Hono mount routes it (not the SPA catch-all HTML).
    const ct = res.headers.get('content-type') ?? '';
    expect(ct).not.toContain('text/html');
  });
});

describe('/api/v1/_smoke guarded route', () => {
  it('12. fd session → 200', async () => {
    stubSession(FD);
    const res = await app.request('/api/v1/_smoke');
    expect(res.status).toBe(200);
  });

  it('13. curator session → 403', async () => {
    stubSession(CURATOR);
    const res = await app.request('/api/v1/_smoke');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Forbidden' });
  });

  it('14. no session → 401', async () => {
    stubSession(null);
    const res = await app.request('/api/v1/_smoke');
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });

  it('15. banned user (getSession → null) → 401, no is_active branch', async () => {
    // Admin plugin rejects a banned session at the auth layer → getSession null.
    stubSession(null);
    const res = await app.request('/api/v1/_smoke');
    expect(res.status).toBe(401);
    // Only the null-user path produces 401; there is no per-route is_active gate.
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });
});

describe('banned message contract', () => {
  it('16. auth exposes the banned message "Аккаунт отключён"', () => {
    // Single source of truth fed into the admin plugin's bannedUserMessage.
    expect(BANNED_USER_MESSAGE).toBe('Аккаунт отключён');
    // And the admin plugin (which consumes bannedUserMessage) is enabled.
    const adminPlugin = (auth.options.plugins ?? []).find(
      (p) => (p as { id?: string }).id === 'admin'
    );
    expect(adminPlugin).toBeDefined();
  });
});

describe('RPC prefix invariant', () => {
  it('17. ApiRoutes (typeof apiRoutes) carries the /api/v1 base in the client', () => {
    // The exported RPC type must reference the v1-prefixed chain so the frontend
    // hono-client resolves to /api/v1/**. Build a client and assert the url.
    const client = hc<ApiRoutes>('http://localhost');
    const url = client.api.v1.health.$url();
    expect(url.pathname).toBe('/api/v1/health');
  });
});
