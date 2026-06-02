import type { ProjectTeamSystemAccessSelect, SystemAccess } from '@payrollinc/shared';
import { request } from '@/lib/api';

export type Access = ProjectTeamSystemAccessSelect;

export const SYSTEMS: SystemAccess[] = ['Jira', 'Claude', 'Confluence', 'Zoom'];

export const accessKeys = {
  list: (memberId: string) => ['members', memberId, 'access'] as const,
};

export function listAccess(projectId: string, memberId: string): Promise<{ access: Access[] }> {
  return request<{ access: Access[] }>(`/projects/${projectId}/team/${memberId}/access`);
}

export function grantAccess(
  projectId: string,
  memberId: string,
  body: { system: SystemAccess; granted_date?: string }
): Promise<Access> {
  return request<Access>(`/projects/${projectId}/team/${memberId}/access`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function revokeAccess(
  projectId: string,
  memberId: string,
  accessId: string,
  body: { revoked_date?: string }
): Promise<Access> {
  return request<Access>(`/projects/${projectId}/team/${memberId}/access/${accessId}/revoke`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
