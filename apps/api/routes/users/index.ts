import { displayUserName, type UserListItem } from '@payrollinc/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { auth } from '../../lib/auth';
import { ValidationError } from '../../lib/errors';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import { softDeleteUser } from '../../services/users';

// Local (zod v4) validation schemas matching @hono/zod-validator; mirror the
// canonical @payrollinc/shared contracts (zod v3).
const roleUpdateSchema = z.object({ role: z.enum(['curator', 'fd', 'docrole']) });
const banUpdateSchema = z.object({ banned: z.boolean(), banReason: z.string().optional() });

// Default page size for the list. The list MUST NOT silently truncate: callers
// get an explicit `total` and can page via ?limit/?offset, or narrow with ?q.
const DEFAULT_LIST_LIMIT = 200;
const MAX_LIST_LIMIT = 1000;

// GET / query contract. `q` searches email (Better Auth defaults to a
// `email`/`contains` match), so a specific user is always reachable regardless
// of how many users exist — no scanning the capped page.
const listQuerySchema = z.object({
  q: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

/**
 * FD user administration routes (F-03), mounted at /api/v1/users. All require
 * `requireRole('fd')`. Role/ban changes go through the Better Auth admin plugin;
 * DELETE is the bespoke soft-delete with the curator-reference 422 guard.
 *
 * Self-protection: an FD cannot demote/ban/delete their OWN account through
 * these routes (defense in depth beyond the disabled UI control) — an FD must
 * not be able to lock out the only super-admin.
 */

// PATCH accepts either a role change or a ban/unban change.
const userPatchSchema = z.union([roleUpdateSchema, banUpdateSchema]);

interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  role?: string | null;
  banned?: boolean | null;
  banReason?: string | null;
  createdAt: Date | string;
  deletedAt?: Date | string | null;
}

function toListItem(u: AdminUserRow): UserListItem {
  return {
    id: u.id,
    // Render the (possibly disabled) display name through the single helper so
    // the « [Отключён]» suffix is consistent everywhere.
    name: displayUserName({ name: u.name, banned: u.banned, deletedAt: u.deletedAt }),
    email: u.email,
    role: (u.role ?? 'docrole') as UserListItem['role'],
    banned: u.banned ?? false,
    banReason: u.banReason ?? null,
    createdAt: new Date(u.createdAt).toISOString(),
    deletedAt: u.deletedAt ? new Date(u.deletedAt).toISOString() : null,
  };
}

export const userRoutes = new Hono()
  .use('*', requireRole('fd'))
  .get('/', zValidator('query', listQuerySchema), async (c) => {
    const { q, limit, offset } = c.req.valid('query');
    const result = (await auth.api.listUsers({
      query: {
        limit: limit ?? DEFAULT_LIST_LIMIT,
        ...(offset !== undefined ? { offset } : {}),
        ...(q ? { searchValue: q } : {}),
      },
      headers: c.req.raw.headers,
    })) as { users: AdminUserRow[]; total?: number };
    return c.json({
      users: result.users.map(toListItem),
      total: result.total ?? result.users.length,
    });
  })
  .patch('/:id', zValidator('json', userPatchSchema), async (c) => {
    const targetId = c.req.param('id');
    const self = c.get('user');
    if (!self) return c.json({ error: 'Unauthorized' }, 401);
    const body = c.req.valid('json') as
      | { role: 'curator' | 'fd' | 'docrole' }
      | { banned: boolean; banReason?: string };

    if ('role' in body) {
      if (targetId === self.id && body.role !== 'fd') {
        throw new ValidationError('Нельзя изменить свою роль');
      }
      await auth.api.setRole({
        body: { userId: targetId, role: body.role },
        headers: c.req.raw.headers,
      });
      return c.json({ id: targetId, role: body.role });
    }

    // ban / unban
    if (body.banned) {
      if (targetId === self.id) {
        throw new ValidationError('Нельзя отключить свою учётную запись');
      }
      await auth.api.banUser({
        body: { userId: targetId, banReason: body.banReason },
        headers: c.req.raw.headers,
      });
      return c.json({ id: targetId, banned: true });
    }
    await auth.api.unbanUser({
      body: { userId: targetId },
      headers: c.req.raw.headers,
    });
    return c.json({ id: targetId, banned: false });
  })
  .delete('/:id', async (c) => {
    const targetId = c.req.param('id');
    const self = c.get('user');
    if (!self) return c.json({ error: 'Unauthorized' }, 401);
    if (targetId === self.id) {
      throw new ValidationError('Нельзя удалить свою учётную запись');
    }
    // Soft-delete with the curator-reference 422 guard (NEVER hard-delete).
    const result = await softDeleteUser(targetId);
    return c.json(result);
  });
