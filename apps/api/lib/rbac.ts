import type { MiddlewareHandler } from 'hono';

/**
 * The single role each user carries (Better-Auth `additionalFields.role`,
 * the `user_role` pg enum). Source of truth for both `requireRole` (module
 * access) and `curatorScope` (row visibility). Re-exported shape mirrors the
 * `user_role` enum in packages/database/schema.ts.
 */
export type UserRole = 'curator' | 'fd' | 'docrole';

/**
 * Module-access guard (rbac §2.5 / decisions G-14). Reads the authenticated
 * user from the session middleware (`c.get('user')`) and:
 *   - no user            → 401 { error: 'Unauthorized' }
 *   - role ∉ roles       → 403 { error: 'Forbidden' }
 *   - otherwise          → await next()
 *
 * Guards are plain middleware, so they compose by stacking
 * (`requireRole('fd')` then a finer guard). Banned sessions are rejected at the
 * auth layer (admin plugin → getSession null), so a banned user lands on the
 * 401 path here — there is no per-route is_active check.
 */
export function requireRole(...roles: UserRole[]): MiddlewareHandler {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    // user.role is the user_role enum but typed as nullable by the
    // additionalField; a missing/unknown role is never in `roles` → 403.
    const role = user.role;
    if (!role || !roles.includes(role)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    return next();
  };
}
