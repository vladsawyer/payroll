import { clientRoles, clients, projects, projectTeamMembers } from '@payrollinc/database/schema';
import type {
  CreateClientInput,
  CreateClientRoleInput,
  UpdateClientInput,
  UpdateClientRoleInput,
} from '@payrollinc/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { activeOnly, softDelete, stampCreate, touchUpdated } from '../lib/audit';
import { ValidationError } from '../lib/errors';
import { isPgError, PG_UNIQUE_VIOLATION } from '../lib/pg-error';

/**
 * Clients (Заказчик) + per-client role tariffs (F-05 / payroll-7lo).
 *
 * Shared module (G-01): NO curator scoping anywhere — every curator reads/writes
 * all clients. `curator_user_id` is set server-side to the acting user (self) and
 * is never accepted from the request body.
 *
 * Tier-1 master (clients): soft-delete via `deleted_at` (INV-37). client_roles is
 * Tier-2 (no `deleted_at`) → role delete is a hard DELETE. INV-5 duplicate
 * `role_name` per client is enforced by the partial-unique index and surfaced as
 * a 422 via the `23505` catch (race-safe, no pre-SELECT).
 */

export type ClientRow = typeof clients.$inferSelect;
export type ClientRoleRow = typeof clientRoles.$inferSelect;

export const duplicateRoleMessage = 'Роль с таким именем уже существует у заказчика';
export const roleInUseMessage = 'Роль используется в назначениях';
export const clientHasChildrenMessage =
  'Нельзя удалить: у заказчика есть активные проекты или участники';

/** Map a unique-violation (INV-5) to the friendly 422; rethrow anything else. */
function mapDuplicateRole(err: unknown): never {
  if (isPgError(err, PG_UNIQUE_VIOLATION)) {
    throw new ValidationError(duplicateRoleMessage);
  }
  throw err;
}

/* ---- Clients ------------------------------------------------------------- */

/** Live clients (excludes soft-deleted), ordered by name. */
export async function listClients(): Promise<ClientRow[]> {
  return db.select().from(clients).where(activeOnly(clients)).orderBy(asc(clients.name));
}

/** Single live client (soft-deleted treated as absent). */
export async function getClient(id: string): Promise<ClientRow | undefined> {
  const [row] = await db
    .select()
    .from(clients)
    .where(and(eq(clients.id, id), isNull(clients.deletedAt)))
    .limit(1);
  return row;
}

export async function createClient(data: CreateClientInput, userId: string): Promise<ClientRow> {
  const [row] = await db
    .insert(clients)
    .values({
      id: crypto.randomUUID(),
      name: data.name,
      curatorUserId: userId, // self — never taken from input (G-01 routing/audit)
      defaultCurrency: data.default_currency ?? null,
      description: data.description ?? null,
      ...stampCreate(userId),
    })
    .returning();
  return row;
}

/** Patch a live client; returns undefined if missing/soft-deleted (no resurrection). */
export async function updateClient(
  id: string,
  patch: UpdateClientInput,
  userId: string
): Promise<ClientRow | undefined> {
  const [row] = await db
    .update(clients)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.default_currency !== undefined ? { defaultCurrency: patch.default_currency } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...touchUpdated(userId),
    })
    .where(and(eq(clients.id, id), isNull(clients.deletedAt)))
    .returning();
  return row;
}

/** True if the client still has any non-deleted project or team-member. */
async function clientHasActiveChildren(clientId: string): Promise<boolean> {
  const [{ referenced }] = await db.execute<{ referenced: boolean }>(sql`
    SELECT (
      EXISTS (SELECT 1 FROM ${projects} WHERE ${projects.clientId} = ${clientId} AND ${projects.deletedAt} IS NULL)
      OR EXISTS (
        SELECT 1 FROM ${projectTeamMembers}
        JOIN ${projects} ON ${projects.id} = ${projectTeamMembers.projectId}
        WHERE ${projects.clientId} = ${clientId} AND ${projectTeamMembers.deletedAt} IS NULL
      )
    ) AS referenced
  `);
  return referenced === true;
}

/** Soft-delete a client (INV-37); 422 if it still has active projects/members. */
export async function softDeleteClient(id: string, userId: string): Promise<{ id: string }> {
  if (await clientHasActiveChildren(id)) {
    throw new ValidationError(clientHasChildrenMessage);
  }
  await db
    .update(clients)
    .set({ ...softDelete(), ...touchUpdated(userId) })
    .where(eq(clients.id, id));
  return { id };
}

/* ---- Client roles (tariffs) --------------------------------------------- */

export async function listClientRoles(clientId: string): Promise<ClientRoleRow[]> {
  return db
    .select()
    .from(clientRoles)
    .where(eq(clientRoles.clientId, clientId))
    .orderBy(asc(clientRoles.roleName));
}

/** Single role by id (used by route guards). */
export async function getClientRole(roleId: string): Promise<ClientRoleRow | undefined> {
  const [row] = await db.select().from(clientRoles).where(eq(clientRoles.id, roleId)).limit(1);
  return row;
}

export async function createClientRole(
  clientId: string,
  data: CreateClientRoleInput,
  userId: string
): Promise<ClientRoleRow> {
  try {
    const [row] = await db
      .insert(clientRoles)
      .values({
        id: crypto.randomUUID(),
        clientId,
        roleName: data.role_name,
        rateType: data.rate_type,
        rate: data.rate,
        currency: data.currency,
        ...stampCreate(userId),
      })
      .returning();
    return row;
  } catch (err) {
    return mapDuplicateRole(err);
  }
}

export async function updateClientRole(
  roleId: string,
  patch: UpdateClientRoleInput,
  userId: string
): Promise<ClientRoleRow | undefined> {
  try {
    const [row] = await db
      .update(clientRoles)
      .set({
        ...(patch.role_name !== undefined ? { roleName: patch.role_name } : {}),
        ...(patch.rate_type !== undefined ? { rateType: patch.rate_type } : {}),
        ...(patch.rate !== undefined ? { rate: patch.rate } : {}),
        ...(patch.currency !== undefined ? { currency: patch.currency } : {}),
        ...touchUpdated(userId),
      })
      .where(eq(clientRoles.id, roleId))
      .returning();
    return row;
  } catch (err) {
    return mapDuplicateRole(err);
  }
}

/** True if any non-deleted team-member references this role (INV — delete guard). */
async function roleHasActiveAssignment(roleId: string): Promise<boolean> {
  const [row] = await db
    .select({ one: sql`1` })
    .from(projectTeamMembers)
    .where(and(eq(projectTeamMembers.clientRoleId, roleId), isNull(projectTeamMembers.deletedAt)))
    .limit(1);
  return row !== undefined;
}

/**
 * Hard-delete a role (Tier-2); 422 if it is used by an ACTIVE assignment. A role
 * referenced only by soft-deleted members is deletable: we detach those rows
 * (null out `client_role_id`) inside the same transaction so the RESTRICT FK does
 * not block the delete, then drop the role.
 */
export async function deleteClientRole(roleId: string, userId: string): Promise<{ id: string }> {
  if (await roleHasActiveAssignment(roleId)) {
    throw new ValidationError(roleInUseMessage);
  }
  await db.transaction(async (tx) => {
    // Detach soft-deleted members that still point at this role (RESTRICT FK).
    await tx
      .update(projectTeamMembers)
      .set({ clientRoleId: null, ...touchUpdated(userId) })
      .where(eq(projectTeamMembers.clientRoleId, roleId));
    await tx.delete(clientRoles).where(eq(clientRoles.id, roleId));
  });
  return { id: roleId };
}
