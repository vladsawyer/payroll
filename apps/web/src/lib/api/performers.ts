import type {
  PerformerApiPii,
  PerformerCreate,
  PerformerSelect,
  PerformerUpdate,
  SnapshotDiffEntry,
} from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, request } from '@/lib/api';

export type Performer = PerformerSelect;

export type PerformerListParams = { q?: string; includeDeleted?: boolean };

export interface PerformerHistoryItem {
  id: string;
  savedAt: string;
  savedBy: string | null;
  snapshot: PerformerApiPii;
}

function buildQuery(params: PerformerListParams): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.includeDeleted) sp.set('includeDeleted', 'true');
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function listPerformers(
  params: PerformerListParams = {}
): Promise<{ performers: Performer[] }> {
  return request<{ performers: Performer[] }>(`/performers${buildQuery(params)}`);
}

export function getPerformer(id: string): Promise<Performer> {
  return request<Performer>(`/performers/${id}`);
}

export function createPerformer(data: PerformerCreate): Promise<Performer> {
  return request<Performer>('/performers', { method: 'POST', body: JSON.stringify(data) });
}

export function updatePerformer(id: string, data: PerformerUpdate): Promise<Performer> {
  return request<Performer>(`/performers/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
}

export function deletePerformer(id: string): Promise<unknown> {
  return request(`/performers/${id}`, { method: 'DELETE' });
}

export function getPerformerHistory(id: string): Promise<{ history: PerformerHistoryItem[] }> {
  return request<{ history: PerformerHistoryItem[] }>(`/performers/${id}/history`);
}

export function getPerformerDiff(
  id: string,
  from: string,
  to: string
): Promise<{ diff: SnapshotDiffEntry[] }> {
  return request<{ diff: SnapshotDiffEntry[] }>(
    `/performers/${id}/history/diff?from=${from}&to=${to}`
  );
}

/* ---- TanStack Query hooks ------------------------------------------------ */

export function usePerformers(params: PerformerListParams) {
  return useQuery({
    queryKey: ['performers', params],
    queryFn: () => listPerformers(params),
  });
}

export function usePerformer(id: string) {
  return useQuery({ queryKey: ['performer', id], queryFn: () => getPerformer(id) });
}

export function usePerformerHistory(id: string) {
  return useQuery({ queryKey: ['performer-history', id], queryFn: () => getPerformerHistory(id) });
}

export function useCreatePerformer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: PerformerCreate) => createPerformer(data),
    onSuccess: () => {
      toast.success('Исполнитель создан');
      qc.invalidateQueries({ queryKey: ['performers'] });
    },
    onError: () => toast.error('Не удалось создать исполнителя'),
  });
}

export function useUpdatePerformer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: PerformerUpdate }) => updatePerformer(id, data),
    onSuccess: (_d, v) => {
      toast.success('Изменения сохранены');
      qc.invalidateQueries({ queryKey: ['performers'] });
      qc.invalidateQueries({ queryKey: ['performer', v.id] });
      qc.invalidateQueries({ queryKey: ['performer-history', v.id] });
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError && err.status === 409) {
        toast.error('Данные изменены другим пользователем');
      } else {
        toast.error('Не удалось сохранить изменения');
      }
    },
  });
}

export function useDeletePerformer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deletePerformer(id),
    onSuccess: () => {
      toast.success('Исполнитель удалён');
      qc.invalidateQueries({ queryKey: ['performers'] });
    },
    onError: (err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 422) {
        toast.error('Не удалось удалить исполнителя');
      }
    },
  });
}
