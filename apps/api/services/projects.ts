import {
  clientRoles,
  clients,
  developers,
  projects,
  projectTeamMembers,
} from '@payrollinc/database/schema';
import type { CreateProjectInput, UpdateProjectInput } from '@payrollinc/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '../db';
import { activeOnly, softDelete, stampCreate, touchUpdated } from '../lib/audit';
import { ValidationError } from '../lib/errors';

/**
 * Projects (Проект) with subprojects (jsonb string[]) (F-06 / payroll-ymx).
 *
 * Shared module (G-01): NO curator scoping. `curator_user_id` is set server-side
 * to the acting user; `client_id` is FK-validated against a LIVE client (422 on a
 * missing/soft-deleted client). subprojects is a whole-array column (replacement,
 * never a merge). Tier-1 master WITHOUT a version column → plain updates, no 409.
 * Soft-delete via `deleted_at` (INV-37): hidden from new ops, kept for history.
 */

export type ProjectRow = typeof projects.$inferSelect;

export const clientUnavailableMessage = 'Заказчик недоступен, выберите другого';

/** A member shell for the drill-down card (level-3 list). */
export type MemberShell = {
  id: string;
  devId: string;
  devName: string;
  performerId: string | null;
  clientRoleId: string | null;
  clientRoleName: string | null;
  curatorUserId: string;
  active: boolean;
  startDate: string;
  endDate: string | null;
};

/** getProjectCard payload: project + client name + active member shells. */
export type ProjectCard = ProjectRow & {
  clientName: string;
  members: MemberShell[];
};

export type ListProjectsArgs = { clientId?: string };

/** Normalize the jsonb subprojects column to a string[] (null → []). */
function normalizeSubprojects(row: ProjectRow): ProjectRow {
  return { ...row, subprojects: (row.subprojects as string[] | null) ?? [] };
}

/** Live projects (excludes soft-deleted), optionally filtered by client. */
export async function listProjects(args: ListProjectsArgs = {}): Promise<ProjectRow[]> {
  const conditions = [activeOnly(projects)];
  if (args.clientId) conditions.push(eq(projects.clientId, args.clientId));
  const rows = await db
    .select()
    .from(projects)
    .where(and(...conditions))
    .orderBy(asc(projects.name));
  return rows.map(normalizeSubprojects);
}

/** Single live project (soft-deleted treated as absent). */
export async function getProject(id: string): Promise<ProjectRow | undefined> {
  const [row] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), isNull(projects.deletedAt)))
    .limit(1);
  return row ? normalizeSubprojects(row) : undefined;
}

/** True if a LIVE client with this id exists. */
async function liveClientExists(clientId: string): Promise<boolean> {
  const [row] = await db
    .select({ one: clients.id })
    .from(clients)
    .where(and(eq(clients.id, clientId), isNull(clients.deletedAt)))
    .limit(1);
  return row !== undefined;
}

export async function createProject(data: CreateProjectInput, userId: string): Promise<ProjectRow> {
  if (!(await liveClientExists(data.client_id))) {
    throw new ValidationError(clientUnavailableMessage);
  }
  const [row] = await db
    .insert(projects)
    .values({
      id: crypto.randomUUID(),
      clientId: data.client_id,
      curatorUserId: userId, // self — never taken from input
      name: data.name,
      description: data.description ?? null,
      subprojects: data.subprojects ?? [],
      ...stampCreate(userId),
    })
    .returning();
  return normalizeSubprojects(row);
}

/** Patch a live project; subprojects replaced wholesale. Undefined if missing/deleted. */
export async function updateProject(
  id: string,
  patch: UpdateProjectInput,
  userId: string
): Promise<ProjectRow | undefined> {
  const [row] = await db
    .update(projects)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.subprojects !== undefined ? { subprojects: patch.subprojects } : {}),
      ...touchUpdated(userId),
    })
    .where(and(eq(projects.id, id), isNull(projects.deletedAt)))
    .returning();
  return row ? normalizeSubprojects(row) : undefined;
}

/** Soft-delete a project (INV-37). Stays resolvable by id for history. */
export async function softDeleteProject(id: string, userId: string): Promise<{ id: string }> {
  await db
    .update(projects)
    .set({ ...softDelete(), ...touchUpdated(userId) })
    .where(eq(projects.id, id));
  return { id };
}

/**
 * Drill-down read model: project + client name + active team-member shells
 * (developer name + client_role name) in one round-trip. Soft-deleted members
 * excluded. Returns undefined for a missing/soft-deleted project.
 */
export async function getProjectCard(id: string): Promise<ProjectCard | undefined> {
  const [project] = await db
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(and(eq(projects.id, id), isNull(projects.deletedAt)))
    .limit(1);
  if (!project) return undefined;

  const members = await db
    .select({
      id: projectTeamMembers.id,
      devId: projectTeamMembers.devId,
      devName: developers.name,
      performerId: projectTeamMembers.performerId,
      clientRoleId: projectTeamMembers.clientRoleId,
      clientRoleName: clientRoles.roleName,
      curatorUserId: projectTeamMembers.curatorUserId,
      active: projectTeamMembers.active,
      startDate: projectTeamMembers.startDate,
      endDate: projectTeamMembers.endDate,
    })
    .from(projectTeamMembers)
    .innerJoin(developers, eq(developers.id, projectTeamMembers.devId))
    .leftJoin(clientRoles, eq(clientRoles.id, projectTeamMembers.clientRoleId))
    .where(and(eq(projectTeamMembers.projectId, id), isNull(projectTeamMembers.deletedAt)))
    .orderBy(asc(developers.name));

  return {
    ...normalizeSubprojects(project.project),
    clientName: project.clientName,
    members,
  };
}
