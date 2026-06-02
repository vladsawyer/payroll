import type { ProjectSelect } from '@payrollinc/shared';
import { request } from '@/lib/api';

export type Project = Omit<ProjectSelect, 'subprojects'> & { subprojects: string[] };

/** A team-member shell on the project card (level-3 list). */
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

export type ProjectCard = Project & { clientName: string; members: MemberShell[] };

export type CreateProjectBody = {
  client_id: string;
  name: string;
  description?: string;
  subprojects?: string[];
};
export type UpdateProjectBody = {
  name?: string;
  description?: string;
  subprojects?: string[];
};

export const projectKeys = {
  all: ['projects'] as const,
  list: (clientId?: string) => ['projects', { clientId: clientId ?? null }] as const,
  detail: (id: string) => ['projects', id] as const,
};

export function listProjects(clientId?: string): Promise<{ projects: Project[] }> {
  const qs = clientId ? `?clientId=${encodeURIComponent(clientId)}` : '';
  return request<{ projects: Project[] }>(`/projects${qs}`);
}

export function getProjectCard(id: string): Promise<ProjectCard> {
  return request<ProjectCard>(`/projects/${id}`);
}

export function createProject(body: CreateProjectBody): Promise<Project> {
  return request<Project>('/projects', { method: 'POST', body: JSON.stringify(body) });
}

export function updateProject(id: string, body: UpdateProjectBody): Promise<Project> {
  return request<Project>(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}

export function deleteProject(id: string): Promise<unknown> {
  return request(`/projects/${id}`, { method: 'DELETE' });
}
