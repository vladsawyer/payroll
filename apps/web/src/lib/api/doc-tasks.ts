import type { DocTaskReady } from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, request } from '@/lib/api';

/**
 * Closing-docs / EDO API client + TanStack Query hooks (F-27 payroll-icw + F-28
 * payroll-58y). The list row carries the joined `devName` for display alongside
 * the camelCase doc_task fields. All mutating verbs send the optimistic version
 * via the canonical `If-Match` header; 409/422 surface as toasts.
 */

/** A doc_task row as returned by GET /doc-tasks (incl. the joined dev name). */
export type DocTaskListItem = {
  id: string;
  month: string;
  curatorUserId: string;
  devId: string;
  devName: string;
  task: string | null;
  docReady: DocTaskReady;
  status: 'pending' | 'done';
  edoSigned: boolean;
  edoSignedAt: string | null;
  version: number;
  updatedAt: string;
  updatedBy: string | null;
};

export const docTaskKeys = {
  all: ['doc-tasks'] as const,
  list: (month: string) => [...docTaskKeys.all, month] as const,
};

function ifMatch(version: number): Record<string, string> {
  return { 'If-Match': String(version) };
}

/* ---- Fetch wrappers ------------------------------------------------------ */

export function listDocTasks(month: string): Promise<{ docTasks: DocTaskListItem[] }> {
  return request(`/doc-tasks?month=${encodeURIComponent(month)}`);
}

export function curatorPatchDocTask(
  id: string,
  version: number,
  patch: { task?: string | null; docReady?: DocTaskReady }
): Promise<DocTaskListItem> {
  return request(`/doc-tasks/${id}`, {
    method: 'PATCH',
    headers: ifMatch(version),
    body: JSON.stringify(patch),
  });
}

export function formDocs(id: string, version: number): Promise<DocTaskListItem> {
  return request(`/doc-tasks/${id}/form-docs`, { method: 'POST', headers: ifMatch(version) });
}

export function signEdo(id: string, version: number): Promise<DocTaskListItem> {
  return request(`/doc-tasks/${id}/sign-edo`, { method: 'POST', headers: ifMatch(version) });
}

/* ---- Shared mutation-error toast (409 conflict / 422 domain) ------------- */

function toastMutationError(err: unknown): void {
  if (err instanceof ApiError && err.status === 409) {
    toast.error('Данные устарели, обновите страницу');
    return;
  }
  if (err instanceof ApiError) {
    // 422 domain messages are ru-RU and safe to surface verbatim.
    toast.error(err.message);
    return;
  }
  toast.error('Не удалось выполнить действие');
}

/* ---- TanStack Query hooks ------------------------------------------------ */

export function useDocTasks(month: string) {
  return useQuery({
    queryKey: docTaskKeys.list(month),
    queryFn: () => listDocTasks(month),
  });
}

function invalidateAll(qc: ReturnType<typeof useQueryClient>): void {
  qc.invalidateQueries({ queryKey: docTaskKeys.all });
}

export function useCuratorPatchDocTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      version,
      patch,
    }: {
      id: string;
      version: number;
      patch: { task?: string | null; docReady?: DocTaskReady };
    }) => curatorPatchDocTask(id, version, patch),
    onSuccess: () => {
      toast.success('Сохранено');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}

export function useFormDocs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) => formDocs(id, version),
    onSuccess: () => {
      toast.success('Документы сформированы');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}

export function useSignEdo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) => signEdo(id, version),
    onSuccess: () => {
      toast.success('ЭДО подписано');
      invalidateAll(qc);
    },
    onError: toastMutationError,
  });
}
