import { adminClient, inferAdditionalFields } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({
  // The server mounts Better Auth under /api/v1/auth (apps/api basePath is
  // /api/v1; auth.ts basePath = /api/v1/auth). The vite proxy forwards /api → API,
  // so only the client base path needs the versioned prefix (payroll-tnc).
  baseURL: `${typeof window !== 'undefined' ? window.location.origin : ''}/api/v1/auth`,
  plugins: [
    // Mirror the server's single `role` enum additionalField (user_role) so
    // authClient.$Infer.Session.user.role is typed (G-06). Was a wrong
    // `roles: 'string[]'` (plural array) — the server field is singular `role`.
    inferAdditionalFields({
      user: {
        role: {
          type: 'string',
        },
      },
    }),
    // Admin plugin client for FD user administration (list/setRole/ban/unban).
    adminClient(),
  ],
});

export const { useSession, signIn, signUp, signOut, forgetPassword, resetPassword, getSession } =
  authClient;

export type Session = typeof authClient.$Infer.Session;
export type User = typeof authClient.$Infer.Session.user;

const ROLES = ['curator', 'fd', 'docrole'] as const;
type Role = (typeof ROLES)[number];

/**
 * Read the user's single `role` off a session-shaped object, defaulting to
 * `docrole` (rbac.md §2.5) when the session is absent or carries no / an unknown
 * role. Accepts a loosely-typed shape so it works with both the live session and
 * test fixtures.
 */
export function getRole(session: { user?: { role?: unknown } } | null | undefined): Role {
  const role = session?.user?.role;
  return typeof role === 'string' && (ROLES as readonly string[]).includes(role)
    ? (role as Role)
    : 'docrole';
}
