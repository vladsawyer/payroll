import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { auth } from '../../lib/auth';
import { ServiceError } from '../../lib/errors';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import { acceptInvite, createInviteWithNotification, previewInvite } from '../../services/invites';

// Request-validation schemas use this app's zod (v4) to match @hono/zod-validator.
// The canonical wire contracts live in @payrollinc/shared (zod v3, consumed by
// the web client + as types); these mirror them 1:1.
const inviteCreateSchema = z.object({
  email: z.string().email(),
  role: z.enum(['curator', 'fd', 'docrole']),
});
const inviteAcceptSchema = z.object({
  token: z.string().min(1),
  name: z.string().min(1),
  password: z.string().min(8),
});

/**
 * Invite endpoints (F-02), mounted under /api/v1/auth.
 *
 *   POST /invite          — FD-only; issues a one-time 7-day token (emailed).
 *   GET  /invite/:token   — PUBLIC (by-token); preview before accept.
 *   POST /invite/accept   — PUBLIC (by-token); sets name+password, creates user.
 *
 * The raw token NEVER appears in any response body — only in the email link.
 * 422 validation comes from zValidator; service errors (404/422) surface via the
 * app-level onError → ServiceError mapping.
 */
export const inviteRoutes = new Hono();

// Own ServiceError mapping so errors map correctly even when this router is
// invoked via `.fetch()` from the auth dispatcher (its return value is a
// Response, so a throw would otherwise be swallowed as a generic 500).
inviteRoutes.onError((err, c) => {
  if (err instanceof ServiceError) {
    return c.json(err.toResponse(), err.status as ContentfulStatusCode);
  }
  throw err;
});

// This router is reached via `.fetch()` from the auth dispatcher with a FRESH
// context (it bypasses app.ts's session middleware), so it must resolve the
// session itself for `requireRole` to read `c.get('user')`.
inviteRoutes.use('*', async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  c.set('user', session?.user ?? null);
  c.set('session', session?.session ?? null);
  return next();
});

inviteRoutes
  .post('/invite', requireRole('fd'), zValidator('json', inviteCreateSchema), async (c) => {
    const { email, role } = c.req.valid('json');
    // requireRole('fd') guarantees a non-null user reached this handler.
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const result = await createInviteWithNotification({ email, role, invitedBy: user.id });
    return c.json(result, 201);
  })
  .get('/invite/:token', async (c) => {
    const preview = await previewInvite(c.req.param('token'));
    return c.json(preview);
  })
  .post('/invite/accept', zValidator('json', inviteAcceptSchema), async (c) => {
    const { token, name, password } = c.req.valid('json');
    const result = await acceptInvite({ rawToken: token, name, password });
    return c.json(result);
  });
