import { describe, expect, it, mock } from 'bun:test';
import { Hono } from 'hono';
import { type UserRole, requireRole } from './rbac';
import { CURATOR, DOCROLE, FD, type TestUser } from './test-helpers';

/**
 * Build a throwaway Hono app whose session middleware injects `user`, then a
 * single guarded route. Returns helpers to issue requests and to observe
 * whether the downstream handler ran.
 */
function mkApp(user: TestUser | null, ...roles: UserRole[]) {
  const handler = mock(() => {});
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('user', user);
    return next();
  });
  app.get('/guarded', requireRole(...roles), (c) => {
    handler();
    return c.json({ ok: true });
  });
  return { app, handler };
}

describe('requireRole', () => {
  it('1. calls next() and runs handler (200) when role matches', async () => {
    const { app, handler } = mkApp(FD, 'fd');
    const res = await app.request('/guarded');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('2. returns 403 Forbidden when role is wrong (curator vs fd), handler not run', async () => {
    const { app, handler } = mkApp(CURATOR, 'fd');
    const res = await app.request('/guarded');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Forbidden' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('3. returns 403 Forbidden for docrole against fd guard', async () => {
    const { app, handler } = mkApp(DOCROLE, 'fd');
    const res = await app.request('/guarded');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Forbidden' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('4. returns 401 Unauthorized when user is null', async () => {
    const { app, handler } = mkApp(null, 'fd');
    const res = await app.request('/guarded');
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('5. multi-role list: fd 200, docrole 200, curator 403', async () => {
    const fd = await mkApp(FD, 'fd', 'docrole').app.request('/guarded');
    expect(fd.status).toBe(200);
    const docrole = await mkApp(DOCROLE, 'fd', 'docrole').app.request('/guarded');
    expect(docrole.status).toBe(200);
    const curator = await mkApp(CURATOR, 'fd', 'docrole').app.request('/guarded');
    expect(curator.status).toBe(403);
  });

  it('6. guards compose: fd passes first guard then blocked by a finer second guard', async () => {
    const finer = mock(() => {});
    const handler = mock(() => {});
    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('user', FD);
      return next();
    });
    app.get(
      '/compose',
      requireRole('fd'),
      // finer guard 403s on a sub-condition (always, for the test).
      async (c) => {
        finer();
        return c.json({ error: 'Forbidden' }, 403);
      },
      (c) => {
        handler();
        return c.json({ ok: true });
      }
    );
    const res = await app.request('/compose');
    expect(res.status).toBe(403);
    expect(finer).toHaveBeenCalledTimes(1); // first guard let it through
    expect(handler).not.toHaveBeenCalled(); // second guard blocked
  });

  it('6b. compose: curator blocked at first guard, second guard never runs', async () => {
    const finer = mock(() => {});
    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('user', CURATOR);
      return next();
    });
    app.get(
      '/compose',
      requireRole('fd'),
      async (c, next) => {
        finer();
        return next();
      },
      (c) => c.json({ ok: true })
    );
    const res = await app.request('/compose');
    expect(res.status).toBe(403);
    expect(finer).not.toHaveBeenCalled();
  });

  it('7. forbidden/unauth responses short-circuit downstream (no leak past guard)', async () => {
    const { app: forbidden, handler: fh } = mkApp(CURATOR, 'fd');
    await forbidden.request('/guarded');
    expect(fh).not.toHaveBeenCalled();

    const { app: unauth, handler: uh } = mkApp(null, 'fd');
    await unauth.request('/guarded');
    expect(uh).not.toHaveBeenCalled();
  });

  it('8. UserRole is exactly the three-role enum (compile-time)', () => {
    const all: UserRole[] = ['curator', 'fd', 'docrole'];
    expect(all).toHaveLength(3);
    // @ts-expect-error — out-of-enum string is rejected by the type.
    const bad: UserRole = 'admin';
    void bad;
  });
});
