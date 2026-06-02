import type {
  Jurisdiction,
  PerformerContractCreate,
  PerformerContractSelect,
  PerformerContractUpdate,
} from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, request } from '@/lib/api';

/** A contract row joined with its contractor display label. */
export type PerformerContract = PerformerContractSelect & {
  displayName: string;
  contractorJurisdiction: Jurisdiction;
};

const base = (performerId: string) => `/performers/${performerId}/contracts`;

export function listContracts(performerId: string): Promise<{ contracts: PerformerContract[] }> {
  return request<{ contracts: PerformerContract[] }>(base(performerId));
}

export function createContract(
  performerId: string,
  data: PerformerContractCreate
): Promise<PerformerContract> {
  return request<PerformerContract>(base(performerId), {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function updateContract(
  performerId: string,
  contractId: string,
  data: PerformerContractUpdate
): Promise<PerformerContract> {
  return request<PerformerContract>(`${base(performerId)}/${contractId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function deleteContract(performerId: string, contractId: string): Promise<unknown> {
  return request(`${base(performerId)}/${contractId}`, { method: 'DELETE' });
}

/* ---- TanStack Query hooks ------------------------------------------------ */

export function useContractsForPerformer(performerId: string) {
  return useQuery({
    queryKey: ['contracts', performerId],
    queryFn: () => listContracts(performerId),
  });
}

export function useCreateContract(performerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: PerformerContractCreate) => createContract(performerId, data),
    onSuccess: () => {
      toast.success('Договор добавлен');
      qc.invalidateQueries({ queryKey: ['contracts', performerId] });
    },
    onError: (err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 422) {
        toast.error('Не удалось сохранить договор');
      }
    },
  });
}

export function useUpdateContract(performerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: PerformerContractUpdate }) =>
      updateContract(performerId, id, data),
    onSuccess: () => {
      toast.success('Договор обновлён');
      qc.invalidateQueries({ queryKey: ['contracts', performerId] });
    },
    onError: (err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 422) {
        toast.error('Не удалось сохранить договор');
      }
    },
  });
}

export function useDeleteContract(performerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (contractId: string) => deleteContract(performerId, contractId),
    onSuccess: () => {
      toast.success('Договор удалён');
      qc.invalidateQueries({ queryKey: ['contracts', performerId] });
    },
    onError: () => toast.error('Не удалось удалить договор'),
  });
}
