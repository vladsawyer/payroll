import { Hono } from 'hono';
import { type AuthType, auth } from '../../lib/auth';
import { loginRateLimit } from '../../lib/rate-limit';
import { inviteRoutes } from './invites';

/**
 * Single owner of everything under /api/v1/auth. A SINGLE `/**` route avoids the
 * RegExpRouter wildcard-shadowing that breaks sibling specific paths (e.g.
 * get-session would 404 if invite routes were a separate `.route()` mount). It
 * dispatches:
 *   - /auth/invite*      → the invite sub-router (F-02), with the prefix stripped
 *   - /auth/sign-in/*    → Better Auth, behind the login rate-limiter (F-01)
 *   - everything else    → Better Auth directly
 */
export const authRoutes = new Hono<{ Bindings: AuthType }>({
  strict: false,
}).on(['POST', 'GET', 'OPTIONS'], '/**', async (c) => {
  const url = new URL(c.req.url);

  // Invite endpoints: rewrite the path so inviteRoutes (which declares /invite*)
  // matches, then delegate. inviteRoutes maps its own ServiceErrors.
  if (url.pathname.includes('/auth/invite')) {
    const rel = url.pathname.replace(/^.*\/auth/, '') || '/';
    const rewritten = new URL(c.req.url);
    rewritten.pathname = rel;
    return inviteRoutes.fetch(new Request(rewritten.toString(), c.req.raw), c.env);
  }

  // Sign-in: rate-limited (the limiter returns its 429 when it blocks).
  if (url.pathname.includes('/sign-in/')) {
    let handlerRes: Response | undefined;
    const limited = await loginRateLimit(c, async () => {
      handlerRes = await auth.handler(c.req.raw);
    });
    return handlerRes ?? limited ?? c.res;
  }

  return auth.handler(c.req.raw);
});
