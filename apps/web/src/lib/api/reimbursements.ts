import type {
  ApproveReimbursementInput,
  ChargeTarget,
  CreateReimbursementInput,
  ProjectReimbursementsSummary,
  ReimbursementSelect,
  UpdateReimbursementInput,
} from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, request } from '@/lib/api';

/**
 * Reimbursements API client + TanStack Query hooks (F-24/F-25/F-26 —
 * payroll-9kq). Money/date are string-decimal / ISO strings on the wire (G-19).
 * `reimbursementKeys` is the shared query-key factory so the curator list, the
 * FD actions, and the project tab all invalidate consistently.
 */

export type Reimbursement = ReimbursementSelect;

export const reimbursementKeys = {
  all: ['reimbursements'] as const,
  lists: () => [...reimbursementKeys.all, 'list'] as const,
  list: (params: ReimbursementListParams) => [...reimbursementKeys.lists(), params] as const,
  project: (projectId: string) => [...reimbursementKeys.all, 'project', projectId] as const,
};

export type ReimbursementListParams = { projectId?: string; status?: string };

function buildQuery(params: ReimbursementListParams): string {
  const sp = new URLSearchParams();
  if (params.projectId) sp.set('project_id', params.projectId);
  if (params.status) sp.set('status', params.status);
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/* ---- Fetch wrappers ------------------------------------------------------ */

export function listReimbursements(
  params: ReimbursementListParams = {}
): Promise<{ reimbursements: Reimbursement[] }> {
  return request(`/reimbursements${buildQuery(params)}`);
}

export function getProjectReimbursements(projectId: string): Promise<ProjectReimbursementsSummary> {
  return request(`/reimbursement-projects/${encodeURIComponent(projectId)}`);
}

export function createReimbursement(input: CreateReimbursementInput): Promise<Reimbursement> {
  return request('/reimbursements', { method: 'POST', body: JSON.stringify(input) });
}

export function updateReimbursement(
  id: string,
  patch: UpdateReimbursementInput
): Promise<Reimbursement> {
  return request(`/reimbursements/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
}

export function deleteReimbursement(id: string): Promise<unknown> {
  return request(`/reimbursements/${id}`, { method: 'DELETE' });
}

export function sendReimbursement(id: string, version: number): Promise<Reimbursement> {
  return request(`/reimbursements/${id}/send`, {
    method: 'POST',
    body: JSON.stringify({ version }),
  });
}

export function approveReimbursement(
  id: string,
  input: ApproveReimbursementInput
): Promise<Reimbursement> {
  return request(`/reimbursements/${id}/approve`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function rejectReimbursement(id: string, version: number): Promise<Reimbursement> {
  return request(`/reimbursements/${id}/reject`, {
    method: 'POST',
    body: JSON.stringify({ version }),
  });
}

export function returnReimbursement(
  id: string,
  returnComment: string,
  version: number
): Promise<Reimbursement> {
  return request(`/reimbursements/${id}/return`, {
    method: 'POST',
    body: JSON.stringify({ return_comment: returnComment, version }),
  });
}

export function payReimbursement(id: string, version: number): Promise<Reimbursement> {
  return request(`/reimbursements/${id}/pay`, {
    method: 'POST',
    body: JSON.stringify({ version }),
  });
}

export function setChargeTarget(
  id: string,
  chargeTarget: ChargeTarget,
  version: number
): Promise<Reimbursement> {
  return request(`/reimbursements/${id}/charge-target`, {
    method: 'PATCH',
    body: JSON.stringify({ charge_target: chargeTarget, version }),
  });
}

/* ---- Shared mutation-error toast (409 conflict / 422 domain) ------------- */

function toastMutationError(err: unknown): void {
  if (err instanceof ApiError && err.status === 409) {
    toast.error('Заявка изменилась, обновите страницу');
    return;
  }
  if (err instanceof ApiError) {
    toast.error(err.message);
    return;
  }
  toast.error('Не удалось выполнить действие');
}

/* ---- TanStack Query hooks ------------------------------------------------ */

export function useReimbursements(params: ReimbursementListParams = {}) {
  return useQuery({
    queryKey: reimbursementKeys.list(params),
    queryFn: () => listReimbursements(params),
  });
}

export function useProjectReimbursements(projectId: string) {
  return useQuery({
    queryKey: reimbursementKeys.project(projectId),
    queryFn: () => getProjectReimbursements(projectId),
    enabled: Boolean(projectId),
  });
}

/** Invalidate the list + every project-tab key so sums stay live (G-01). */
function invalidateAll(qc: ReturnType<typeof useQueryClient>): void {
  qc.invalidateQueries({ queryKey: reimbursementKeys.all });
}

export function useCreateReimbursement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateReimbursementInput) => createReimbursement(input),
    onSuccess: () => {
      toast.success('Возмещение создано');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}

export function useUpdateReimbursement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateReimbursementInput }) =>
      updateReimbursement(id, patch),
    onSuccess: () => {
      toast.success('Возмещение обновлено');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}

export function useDeleteReimbursement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteReimbursement(id),
    onSuccess: () => {
      toast.success('Возмещение удалено');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}

export function useSendReimbursement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      sendReimbursement(id, version),
    onSuccess: () => {
      toast.success('Заявка отправлена ФД');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}

export function useApproveReimbursement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ApproveReimbursementInput }) =>
      approveReimbursement(id, input),
    onSuccess: () => {
      toast.success('Возмещение утверждено');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}

export function useRejectReimbursement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      rejectReimbursement(id, version),
    onSuccess: () => {
      toast.success('Возмещение отклонено');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}

export function useReturnReimbursement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      returnComment,
      version,
    }: {
      id: string;
      returnComment: string;
      version: number;
    }) => returnReimbursement(id, returnComment, version),
    onSuccess: () => {
      toast.success('Возмещение возвращено на доработку');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}

export function usePayReimbursement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) => payReimbursement(id, version),
    onSuccess: () => {
      toast.success('Возмещение отмечено как оплаченное');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}

export function useSetChargeTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      chargeTarget,
      version,
    }: {
      id: string;
      chargeTarget: ChargeTarget;
      version: number;
    }) => setChargeTarget(id, chargeTarget, version),
    onSuccess: () => {
      toast.success('Источник списания обновлён');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}
