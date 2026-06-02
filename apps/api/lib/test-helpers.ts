import type { UserRole } from './rbac';

/**
 * Session-user shape used across rbac/scope/app tests. Carries the fields
 * `requireRole`/`curatorScope` read (`id`, `role`) plus the rest of the
 * Better-Auth session-user shape so it is assignable to `c.get('user')`.
 */
export type TestUser = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  emailVerified: boolean;
  banned: boolean | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Factory for a session user with the given role (and optional id). */
export function mkUser(role: UserRole, id = `user-${role}`): TestUser {
  return {
    id,
    email: `${id}@example.com`,
    name: id,
    role,
    emailVerified: true,
    banned: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

export const CURATOR = mkUser('curator');
export const FD = mkUser('fd');
export const DOCROLE = mkUser('docrole');
