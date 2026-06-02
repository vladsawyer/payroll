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
