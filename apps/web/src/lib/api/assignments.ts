import type { AssignmentSelect } from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, request } from '@/lib/api';

/**
 * Assignments API client (F-14 / payroll-tx7). Thin typed fetch over the v1
 * `/assignments` Hono routes. Money is a string decimal end-to-end (never JS
 * float). The INV-1 duplicate (422 «Назначение уже существует») is rethrown so
 * the create dialog can branch on `err.status === 422`.
 */

/** An assignment row as returned by the API (Drizzle row → camelCase). */
export type Assignment = AssignmentSelect;

export const SYNCED_ROLE_SENTINEL = '__synced__';

export type AssignmentListParams = { devId?: string; projectId?: string };

function buildQuery(params: AssignmentListParams): string {
  const sp = new URLSearchParams();
  if (params.devId) sp.set('dev_id', params.devId);
  if (params.projectId) sp.set('project_id', params.projectId);
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export type CreateAssignmentBody = {
  dev_id: string;
  project_id: string;
  role: string;
  rate_type: 'monthly' | 'hourly';
  rate: string;
  rate_currency: string;
  payout_currency: string;
  contractor_id?: string | null;
  performer_id?: string | null;
};

export type RateEditBody = {
  rate: string;
  rate_currency: string;
  effective_from?: string;
};

export function listAssignments(params: AssignmentListParams = {}): Promise<{
  assignments: Assignment[];
}> {
  return request<{ assignments: Assignment[] }>(`/assignments${buildQuery(params)}`);
}

export function createAssignment(body: CreateAssignmentBody): Promise<Assignment> {
  return request<Assignment>('/assignments', { method: 'POST', body: JSON.stringify(body) });
}

export function updateAssignmentRate(id: string, body: RateEditBody): Promise<Assignment> {
  return request<Assignment>(`/assignments/${id}/rate`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deleteAssignment(id: string): Promise<unknown> {
  return request(`/assignments/${id}`, { method: 'DELETE' });
}

/* ---- TanStack Query hooks ------------------------------------------------ */

export function useAssignments(params: AssignmentListParams = {}) {
  return useQuery({
    queryKey: ['assignments', params],
    queryFn: () => listAssignments(params),
  });
}

export function useCreateAssignment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAssignmentBody) => createAssignment(body),
    onSuccess: () => {
      toast.success('Назначение создано');
      qc.invalidateQueries({ queryKey: ['assignments'] });
    },
    // 422 (duplicate triple) is handled inline by the create dialog; surface a
    // glance-level toast for anything else.
    onError: (err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 422) {
        toast.error('Не удалось сохранить. Попробуйте ещё раз.');
      } else {
        toast.error('Назначение уже существует');
      }
    },
  });
}

export function useUpdateRate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: RateEditBody }) =>
      updateAssignmentRate(id, body),
    onSuccess: () => {
      toast.success('Ставка обновлена');
      qc.invalidateQueries({ queryKey: ['assignments'] });
    },
    onError: () => toast.error('Не удалось обновить ставку'),
  });
}

export function useDeleteAssignment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteAssignment(id),
    onSuccess: () => {
      toast.success('Назначение удалено');
      qc.invalidateQueries({ queryKey: ['assignments'] });
    },
    onError: () => toast.error('Не удалось удалить назначение'),
  });
}
