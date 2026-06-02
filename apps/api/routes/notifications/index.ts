import { Hono } from 'hono';
import { requireRole } from '../../lib/rbac';
import {
  countUnreadForRole,
  getForRole,
  listForRole,
  markRead,
  type NotificationRow,
} from '../../services/notifications';

/**
 * Append-only notifications feed (F-32 / payroll-qfe), mounted at
 * /api/v1/notifications.
 *
 * RBAC: any authenticated role (curator/fd/docrole) — the role ITSELF is the
 * filter, so there is no per-verb role restriction beyond "must be signed in".
 *
 * G-06 / INV-44 (the load-bearing invariant): `for_role` is ALWAYS the session
 * user's single role (`c.get('user').role`). A client `?role=` query param is
 * NEVER honored — a curator can never read the fd feed. The feed is append-only:
 * GET (read) + PATCH /:id/read (flip read_at) are the ONLY surfaces; no DELETE,
 * no body that mutates type/message (the 30-day purge is the only deletion).
 */

function toWire(r: NotificationRow) {
  return {
    id: r.id,
    type: r.type,
    message: r.message,
    forRole: r.forRole,
    readAt: r.readAt ? r.readAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  };
}

export const notificationRoutes = new Hono()
  .use('*', requireRole('curator', 'fd', 'docrole'))
  // GET /notifications — the session-role feed + authoritative unread count.
  // The role is bound server-side; any `?role=` is ignored entirely (G-06).
  .get('/', async (c) => {
    const role = c.get('user')!.role!;
    const [items, unreadCount] = await Promise.all([listForRole(role), countUnreadForRole(role)]);
    return c.json({ items: items.map(toWire), unreadCount });
  })
  // PATCH /notifications/:id/read — flip read_at to NOW for an OWN-role row.
  // Idempotent: a re-click on an already-read own row returns 200 with the row;
  // a wrong-role id or unknown id → 404 (never 403, never a silent 200).
  .patch('/:id/read', async (c) => {
    const role = c.get('user')!.role!;
    const id = c.req.param('id');
    const flipped = await markRead(id, role);
    if (flipped) {
      return c.json(toWire(flipped));
    }
    // 0 rows flipped: either already-read (own row) → idempotent 200, or
    // wrong-role/unknown → 404.
    const existing = await getForRole(id, role);
    if (existing) {
      return c.json(toWire(existing));
    }
    return c.json({ error: 'Not Found' }, 404);
  });
