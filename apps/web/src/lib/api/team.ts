import type {
  ProjectTeamMemberSelect,
  ProjectTeamRateHistorySelect,
  RateType,
} from '@payrollinc/shared';
import { request } from '@/lib/api';

export type Member = ProjectTeamMemberSelect;

export type MemberCard = Member & {
  devName: string;
  performerName: string | null;
  clientRoleName: string | null;
  effectiveRate: ProjectTeamRateHistorySelect | undefined;
};

export type AddMemberBody = {
  dev_id: string;
  performer_id?: string;
  client_role_id?: string;
  curator_user_id: string;
  start_date: string;
  rate: string;
  rate_type: RateType;
  rate_currency: string;
};

export type PatchMemberBody = {
  performer_id?: string | null;
  client_role_id?: string | null;
  curator_user_id?: string;
  start_date?: string;
};

export type ChangeRateBody = {
  rate: string;
  rate_type: RateType;
  rate_currency: string;
  effective_from: string;
};

export const memberKeys = {
  list: (projectId: string) => ['projects', projectId, 'team'] as const,
  detail: (memberId: string) => ['members', memberId] as const,
};

export function listMembers(projectId: string): Promise<{ members: Member[] }> {
  return request<{ members: Member[] }>(`/projects/${projectId}/team`);
}

export function getMemberCard(projectId: string, memberId: string): Promise<MemberCard> {
  return request<MemberCard>(`/projects/${projectId}/team/${memberId}`);
}

export function addMember(projectId: string, body: AddMemberBody): Promise<Member> {
  return request<Member>(`/projects/${projectId}/team`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function patchMember(
  projectId: string,
  memberId: string,
  body: PatchMemberBody,
  version: number
): Promise<Member> {
  return request<Member>(`/projects/${projectId}/team/${memberId}`, {
    method: 'PATCH',
    headers: { 'If-Match': String(version) },
    body: JSON.stringify(body),
  });
}

export function changeMemberRate(
  projectId: string,
  memberId: string,
  body: ChangeRateBody
): Promise<Member> {
  return request<Member>(`/projects/${projectId}/team/${memberId}/rate`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function offboardMember(
  projectId: string,
  memberId: string,
  endDate: string
): Promise<Member> {
  return request<Member>(`/projects/${projectId}/team/${memberId}/offboard`, {
    method: 'POST',
    body: JSON.stringify({ end_date: endDate }),
  });
}

export function deleteMember(projectId: string, memberId: string): Promise<unknown> {
  return request(`/projects/${projectId}/team/${memberId}`, { method: 'DELETE' });
}
