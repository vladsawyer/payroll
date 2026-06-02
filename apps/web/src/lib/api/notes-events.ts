import type { EventType, ProjectTeamEventSelect, ProjectTeamNoteSelect } from '@payrollinc/shared';
import { request } from '@/lib/api';

export type Note = ProjectTeamNoteSelect;
export type Event = ProjectTeamEventSelect;

export const noteKeys = {
  list: (memberId: string) => ['members', memberId, 'notes'] as const,
};
export const eventKeys = {
  list: (memberId: string, type?: EventType | '') =>
    ['members', memberId, 'events', type ?? ''] as const,
};

export function listNotes(projectId: string, memberId: string): Promise<{ notes: Note[] }> {
  return request<{ notes: Note[] }>(`/projects/${projectId}/team/${memberId}/notes`);
}

export function createNote(
  projectId: string,
  memberId: string,
  body: { date: string; text: string }
): Promise<Note> {
  return request<Note>(`/projects/${projectId}/team/${memberId}/notes`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function updateNote(
  projectId: string,
  memberId: string,
  noteId: string,
  body: { date?: string; text?: string }
): Promise<Note> {
  return request<Note>(`/projects/${projectId}/team/${memberId}/notes/${noteId}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deleteNote(projectId: string, memberId: string, noteId: string): Promise<unknown> {
  return request(`/projects/${projectId}/team/${memberId}/notes/${noteId}`, { method: 'DELETE' });
}

export function listEvents(
  projectId: string,
  memberId: string,
  type?: EventType | ''
): Promise<{ events: Event[] }> {
  const qs = type ? `?type=${type}` : '';
  return request<{ events: Event[] }>(`/projects/${projectId}/team/${memberId}/events${qs}`);
}
