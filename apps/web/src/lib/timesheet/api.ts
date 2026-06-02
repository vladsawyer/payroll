import type {
  ClientTimesheetResponse,
  DaysMap,
  SyncToPaymentsResult,
  TimesheetGridRow,
} from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, request } from '@/lib/api';

/**
 * Typed client + TanStack Query hooks for the timesheet module (payroll-cd8 /
 * F-22 + payroll-nat / F-23). The `days` map is the wire shape from
 * `@payrollinc/shared`. Cell upserts carry `If-Match: row.version` (409 →
 * invalidate + «обновите»). The sync action carries a fresh
 * `Idempotency-Key` per user click.
 */

export const timesheetQueryKey = (clientId: string, month: string) =>
  ['timesheet', clientId, month] as const;

export function getClientTimesheet(
  clientId: string,
  month: string
): Promise<ClientTimesheetResponse> {
  return request<ClientTimesheetResponse>(
    `/clients/${encodeURIComponent(clientId)}/timesheet?month=${encodeURIComponent(month)}`
  );
}

export function upsertTimesheetEntry(
  clientId: string,
  projectId: string,
  teamMemberId: string,
  month: string,
  version: number,
  days: DaysMap
): Promise<{ version: number; days: DaysMap }> {
  return request(
    `/clients/${encodeURIComponent(clientId)}/timesheet/${encodeURIComponent(projectId)}/${encodeURIComponent(teamMemberId)}?month=${encodeURIComponent(month)}`,
    {
      method: 'PATCH',
      headers: { 'If-Match': String(version) },
      body: JSON.stringify({ days }),
    }
  );
}

export function syncToPayments(
  clientId: string,
  month: string,
  idempotencyKey: string
): Promise<SyncToPaymentsResult> {
  return request<SyncToPaymentsResult>(
    `/clients/${encodeURIComponent(clientId)}/timesheet/sync-to-payments?month=${encodeURIComponent(month)}`,
    { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey } }
  );
}

export function useClientTimesheet(clientId: string, month: string) {
  return useQuery({
    queryKey: timesheetQueryKey(clientId, month),
    queryFn: () => getClientTimesheet(clientId, month),
  });
}

/** Cell-edit / FT-toggle mutation. The grid component supplies the full map. */
export function useUpsertTimesheetEntry(clientId: string, month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      projectId,
      teamMemberId,
      version,
      days,
    }: {
      projectId: string;
      teamMemberId: string;
      version: number;
      days: DaysMap;
    }) => upsertTimesheetEntry(clientId, projectId, teamMemberId, month, version, days),
    onSuccess: () => qc.invalidateQueries({ queryKey: timesheetQueryKey(clientId, month) }),
    onError: (err: unknown) => {
      if (err instanceof ApiError && err.status === 409) {
        toast.error('Таймшит изменён, обновите страницу');
        qc.invalidateQueries({ queryKey: timesheetQueryKey(clientId, month) });
        return;
      }
      toast.error(err instanceof ApiError ? err.message : 'Не удалось сохранить часы');
    },
  });
}

/** The «→ В выплаты» sync mutation. A fresh Idempotency-Key per click. */
export function useSyncToPayments(clientId: string, month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey }: { idempotencyKey: string }) =>
      syncToPayments(clientId, month, idempotencyKey),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: timesheetQueryKey(clientId, month) });
      qc.invalidateQueries({ queryKey: ['payments', month] });
    },
  });
}

export type { TimesheetGridRow };
