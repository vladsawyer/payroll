import { z } from 'zod';
import { type Role, roleEnum } from './enums';

/**
 * User / identity contracts shared by the auth epic (invite F-02, user-admin
 * F-03). The `user_role` enum (`roleEnum`) is the single source of truth.
 */

/** Alias mirroring the API's `UserRole` so web + api speak one role type. */
export type UserRole = Role;

/* ---- Display helpers ------------------------------------------------------ */

/**
 * ru-RU label for a role. The SINGLE source for role display text across the
 * invite badge, the role `Select`, and the admin users table. Unknown → «—».
 */
export function roleLabel(role: Role): string {
  switch (role) {
    case 'curator':
      return 'Куратор';
    case 'fd':
      return 'Финансовый директор';
    case 'docrole':
      return 'Документовед';
    default:
      return '—';
  }
}

/**
 * The display name for a user, with the « [Отключён]» suffix appended when the
 * account is deactivated (soft-deleted OR banned). This is the SINGLE source for
 * the suffix — every list that renders a (possibly disabled) user name MUST call
 * this rather than inlining the string (G-04 / F-03).
 */
export function displayUserName(user: {
  name: string;
  banned?: boolean | null;
  deletedAt?: Date | string | null;
}): string {
  const disabled = user.banned === true || user.deletedAt != null;
  return disabled ? `${user.name} [Отключён]` : user.name;
}

/* ---- Invite (F-02) -------------------------------------------------------- */

/** FD may assign any of the three roles, including another fd (G-05). */
export const inviteCreateSchema = z.object({
  email: z.string().email(),
  role: roleEnum,
});
export type InviteCreate = z.infer<typeof inviteCreateSchema>;

export const inviteAcceptSchema = z.object({
  token: z.string().min(1),
  name: z.string().min(1),
  password: z.string().min(8),
});
export type InviteAccept = z.infer<typeof inviteAcceptSchema>;

export const invitePreviewResponseSchema = z.object({
  email: z.string(),
  role: roleEnum,
  expiresAt: z.string(),
});
export type InvitePreviewResponse = z.infer<typeof invitePreviewResponseSchema>;

/* ---- User administration (F-03) ------------------------------------------ */

export const userListItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: roleEnum,
  banned: z.boolean(),
  banReason: z.string().nullable().optional(),
  createdAt: z.string(),
  deletedAt: z.string().nullable(),
});
export type UserListItem = z.infer<typeof userListItemSchema>;

export const userRoleUpdateSchema = z.object({
  role: roleEnum,
});
export type UserRoleUpdate = z.infer<typeof userRoleUpdateSchema>;

export const userBanUpdateSchema = z.object({
  banned: z.boolean(),
  banReason: z.string().optional(),
});
export type UserBanUpdate = z.infer<typeof userBanUpdateSchema>;
