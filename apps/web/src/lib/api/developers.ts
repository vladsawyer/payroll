import type { DeveloperSelect } from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, request } from '@/lib/api';

/** A developer row as returned by the API (Drizzle row → camelCase). */
export type Developer = Pick<DeveloperSelect, 'id' | 'name'> & {
  deletedAt: string | null;
};

export type DeveloperListParams = { q?: string; includeDeleted?: boolean };

function buildQuery(params: DeveloperListParams): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.includeDeleted) sp.set('includeDeleted', 'true');
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function listDevelopers(params: DeveloperListParams = {}): Promise<{
  developers: Developer[];
}> {
  return request<{ developers: Developer[] }>(`/developers${buildQuery(params)}`);
}

export function createDeveloper(name: string): Promise<Developer> {
  return request<Developer>('/developers', { method: 'POST', body: JSON.stringify({ name }) });
}

export function updateDeveloper(id: string, name: string): Promise<Developer> {
  return request<Developer>(`/developers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
}

export function deleteDeveloper(id: string): Promise<unknown> {
  return request(`/developers/${id}`, { method: 'DELETE' });
}

/* ---- TanStack Query hooks ------------------------------------------------ */

export function useDevelopers(params: DeveloperListParams) {
  return useQuery({
    queryKey: ['developers', params],
    queryFn: () => listDevelopers(params),
  });
}

export function useCreateDeveloper() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => createDeveloper(name),
    onSuccess: () => {
      toast.success('Разработчик добавлен');
      qc.invalidateQueries({ queryKey: ['developers'] });
    },
    onError: () => toast.error('Не удалось добавить разработчика'),
  });
}

export function useUpdateDeveloper() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => updateDeveloper(id, name),
    onSuccess: () => {
      toast.success('Имя обновлено');
      qc.invalidateQueries({ queryKey: ['developers'] });
    },
    onError: () => toast.error('Не удалось обновить имя'),
  });
}

export function useDeleteDeveloper() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteDeveloper(id),
    onSuccess: () => {
      toast.success('Разработчик удалён');
      qc.invalidateQueries({ queryKey: ['developers'] });
    },
    // 422 (referenced) is handled inline by the caller; rethrow so it can read err.message.
    onError: (err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 422) {
        toast.error('Не удалось удалить разработчика');
      }
    },
  });
}
