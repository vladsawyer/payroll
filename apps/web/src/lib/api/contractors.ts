import type {
  ContractorCreate,
  ContractorSelect,
  ContractorUpdate,
  Jurisdiction,
} from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, request } from '@/lib/api';

/** A contractor row as returned by the API (row + computed displayName). */
export type Contractor = ContractorSelect & { displayName: string };

export type ContractorListParams = {
  q?: string;
  jurisdiction?: Jurisdiction;
  includeDeleted?: boolean;
};

function buildQuery(params: ContractorListParams): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.jurisdiction) sp.set('jurisdiction', params.jurisdiction);
  if (params.includeDeleted) sp.set('includeDeleted', 'true');
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function listContractors(
  params: ContractorListParams = {}
): Promise<{ contractors: Contractor[] }> {
  return request<{ contractors: Contractor[] }>(`/contractors${buildQuery(params)}`);
}

export function getContractor(id: string): Promise<Contractor> {
  return request<Contractor>(`/contractors/${id}`);
}

export function createContractor(data: ContractorCreate): Promise<Contractor> {
  return request<Contractor>('/contractors', { method: 'POST', body: JSON.stringify(data) });
}

export function updateContractor(id: string, data: ContractorUpdate): Promise<Contractor> {
  return request<Contractor>(`/contractors/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function deleteContractor(id: string): Promise<unknown> {
  return request(`/contractors/${id}`, { method: 'DELETE' });
}

/* ---- TanStack Query hooks ------------------------------------------------ */

export function useContractors(params: ContractorListParams) {
  return useQuery({
    queryKey: ['contractors', params],
    queryFn: () => listContractors(params),
  });
}

export function useCreateContractor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: ContractorCreate) => createContractor(data),
    onSuccess: () => {
      toast.success('Плательщик добавлен');
      qc.invalidateQueries({ queryKey: ['contractors'] });
    },
    onError: (err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 422) {
        toast.error('Не удалось сохранить плательщика');
      }
    },
  });
}

export function useUpdateContractor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: ContractorUpdate }) =>
      updateContractor(id, data),
    onSuccess: () => {
      toast.success('Изменения сохранены');
      qc.invalidateQueries({ queryKey: ['contractors'] });
    },
    onError: (err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 422) {
        toast.error('Не удалось сохранить изменения');
      }
    },
  });
}

export function useDeleteContractor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteContractor(id),
    onSuccess: () => {
      toast.success('Плательщик удалён');
      qc.invalidateQueries({ queryKey: ['contractors'] });
    },
    onError: (err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 422) {
        toast.error('Не удалось удалить плательщика');
      }
    },
  });
}
