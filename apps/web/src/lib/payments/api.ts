import type { EntryGuards } from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, request } from '@/lib/api';

/**
 * Typed client + TanStack Query hooks for the payments module (epic
 * payroll-b7w). Money is a string-decimal end-to-end. `If-Match: row.version`
 * on every mutation; 409 → invalidate + «обновите», 422 → show the guard reason.
 */

export type PayoutBreakdown = {
  rate: string | null;
  rateCurrency: string;
  payoutCurrency: string;
  kind: 'monthly' | 'hourly';
  workDays: number;
  worked: string;
  payout: string;
  currenciesReady: boolean;
};

export type EntryRow = {
  id: string;
  curatorUserId: string;
  assignmentId: string;
  devId: string;
  developer: string;
  project: string;
  clientRole: string | null;
  rateType: 'monthly' | 'hourly';
  rate: string | null;
  worked: string;
  payout: string;
  paymentStatus: string;
  comment: string | null;
  contractor: string | null;
  performer: string | null;
  adjustment: string;
  deferredToMonth: string | null;
  version: number;
  entryEditLocked: boolean;
  breakdown: PayoutBreakdown;
};

export type ReserveLine = {
  entry_id: string;
  developer: string;
  project: string;
  amount: string;
  currency: string;
  source_month: string;
  target_month: string;
};

export type Reserve = { incoming: ReserveLine[]; outgoing: ReserveLine[] };

export type PaymentsResponse = { entries: EntryRow[]; reserve?: Reserve };

export const paymentsQueryKey = (month: string) => ['payments', month] as const;
export const entryGuardsQueryKey = (id: string) => ['payments', id, 'guards'] as const;

/* ---- raw requests -------------------------------------------------------- */

export function getPayments(month: string): Promise<PaymentsResponse> {
  return request<PaymentsResponse>(`/payments?month=${encodeURIComponent(month)}`);
}

export function patchEntry(
  id: string,
  version: number,
  patch: { worked?: string; adjustment?: string; comment?: string | null }
): Promise<EntryRow> {
  return request<EntryRow>(`/payments/${id}`, {
    method: 'PATCH',
    headers: { 'If-Match': String(version) },
    body: JSON.stringify(patch),
  });
}

export function changeStatus(id: string, version: number, to: string): Promise<EntryRow> {
  return request<EntryRow>(`/payments/${id}/status`, {
    method: 'PATCH',
    headers: { 'If-Match': String(version) },
    body: JSON.stringify({ to }),
  });
}

export function deferEntry(
  id: string,
  version: number,
  deferredToMonth: string
): Promise<EntryRow> {
  return request<EntryRow>(`/payments/${id}/defer`, {
    method: 'POST',
    headers: { 'If-Match': String(version) },
    body: JSON.stringify({ deferred_to_month: deferredToMonth }),
  });
}

export function undeferEntry(id: string, version: number): Promise<EntryRow> {
  return request<EntryRow>(`/payments/${id}/defer`, {
    method: 'DELETE',
    headers: { 'If-Match': String(version) },
  });
}

export function getEntryGuards(id: string): Promise<EntryGuards> {
  return request<EntryGuards>(`/payments/${id}/guards`);
}

/* ---- payroll-1uy: PaymentSplits (FD R/W) -------------------------------- */

export type SplitStatus = 'not_ready' | 'ready' | 'payment_ready' | 'paid';

export type SplitRow = {
  id: string;
  month: string;
  devId: string;
  contractorId: string;
  performerId: string;
  contractor: string | null;
  performer: string | null;
  amount: string;
  currency: string;
  payDate: string | null;
  status: string;
  version: number;
};

export type SplitCreateInput = {
  contractorId: string;
  performerId: string;
  amount: string;
  currency: string;
  payDate?: string | null;
};

export const splitsQueryKey = (month: string, devId: string) => ['splits', month, devId] as const;

export function getSplits(month: string, devId: string): Promise<SplitRow[]> {
  return request<SplitRow[]>(
    `/payments/${encodeURIComponent(devId)}/splits?month=${encodeURIComponent(month)}`
  );
}

export function createSplit(
  month: string,
  devId: string,
  body: SplitCreateInput
): Promise<SplitRow> {
  return request<SplitRow>(
    `/payments/${encodeURIComponent(devId)}/splits?month=${encodeURIComponent(month)}`,
    { method: 'POST', body: JSON.stringify(body) }
  );
}

export function patchSplitFields(
  devId: string,
  splitId: string,
  version: number,
  patch: { amount?: string; currency?: string; payDate?: string | null }
): Promise<SplitRow> {
  return request<SplitRow>(
    `/payments/${encodeURIComponent(devId)}/splits/${encodeURIComponent(splitId)}`,
    { method: 'PATCH', body: JSON.stringify({ ...patch, version }) }
  );
}

export function transitionSplit(
  devId: string,
  splitId: string,
  expectedFrom: SplitStatus,
  to: SplitStatus,
  version: number
): Promise<SplitRow> {
  return request<SplitRow>(
    `/payments/${encodeURIComponent(devId)}/splits/${encodeURIComponent(splitId)}`,
    { method: 'PATCH', body: JSON.stringify({ status: to, expectedFrom, version }) }
  );
}

export function deleteSplits(month: string, devId: string): Promise<{ deleted: number }> {
  return request<{ deleted: number }>(
    `/payments/${encodeURIComponent(devId)}/splits?month=${encodeURIComponent(month)}`,
    { method: 'DELETE' }
  );
}

export function useSplits(month: string, devId: string, enabled = true) {
  return useQuery({
    queryKey: splitsQueryKey(month, devId),
    queryFn: () => getSplits(month, devId),
    enabled,
  });
}

/* ---- payroll-2pp: FD payout summary ------------------------------------- */

export type PerCurrencyAmount = { currency: string; amount: string };

export type PayoutSummaryRow = {
  entryId: string;
  devId: string;
  devName: string;
  project: string;
  role: string | null;
  rateType: 'monthly' | 'hourly';
  rate: string | null;
  worked: string;
  payout: string;
  payoutCurrency: string;
  paymentStatus: string;
  curatorUserId: string;
  curator: string | null;
  payerId: string | null;
  payer: string | null;
  performerId: string | null;
  performer: string | null;
};

export type DeveloperGroup = {
  devId: string;
  devName: string;
  rows: PayoutSummaryRow[];
  subtotalsByCurrency: PerCurrencyAmount[];
};

export type StatusSection = {
  status: string;
  count: number;
  amountsByCurrency: PerCurrencyAmount[];
};

export type CurrencySection = { currency: string; total: string };

export type PayoutSummary = {
  rows: PayoutSummaryRow[];
  groups: DeveloperGroup[];
  summary: { statusSections: StatusSection[]; currencySections: CurrencySection[] };
};

export type SummaryFilters = {
  month: string;
  range?: boolean;
  endMonth?: string;
  developerIds?: string[];
  projectIds?: string[];
  paymentStatuses?: string[];
  payerIds?: string[];
  curatorIds?: string[];
};

export const payoutSummaryQueryKey = (f: SummaryFilters) => ['payout-summary', f] as const;

export function getPayoutSummary(f: SummaryFilters): Promise<PayoutSummary> {
  const p = new URLSearchParams();
  p.set('month', f.month);
  if (f.range) p.set('range', 'true');
  if (f.endMonth) p.set('end_month', f.endMonth);
  if (f.developerIds?.length) p.set('developer_ids', f.developerIds.join(','));
  if (f.projectIds?.length) p.set('project_ids', f.projectIds.join(','));
  if (f.paymentStatuses?.length) p.set('payment_statuses', f.paymentStatuses.join(','));
  if (f.payerIds?.length) p.set('payer_ids', f.payerIds.join(','));
  if (f.curatorIds?.length) p.set('curator_ids', f.curatorIds.join(','));
  return request<PayoutSummary>(`/payments?${p.toString()}`);
}

export function getPayoutText(entryId: string): Promise<{ text: string }> {
  return request<{ text: string }>(`/payments/${encodeURIComponent(entryId)}/payout-text`);
}

export function usePayoutSummary(f: SummaryFilters, enabled = true) {
  return useQuery({
    queryKey: payoutSummaryQueryKey(f),
    queryFn: () => getPayoutSummary(f),
    enabled,
  });
}

/* ---- TanStack Query hooks ------------------------------------------------ */

export function usePayments(month: string) {
  return useQuery({ queryKey: paymentsQueryKey(month), queryFn: () => getPayments(month) });
}

export function useEntryGuards(id: string, enabled = true) {
  return useQuery({
    queryKey: entryGuardsQueryKey(id),
    queryFn: () => getEntryGuards(id),
    enabled,
  });
}

/** Shared 409/422 toast + invalidation handler for payments mutations. */
function paymentsErrorHandler(qc: ReturnType<typeof useQueryClient>, month: string) {
  return (err: unknown) => {
    if (err instanceof ApiError && err.status === 409) {
      toast.error('Запись изменена, обновите данные');
      qc.invalidateQueries({ queryKey: paymentsQueryKey(month) });
      return;
    }
    toast.error(err instanceof ApiError ? err.message : 'Не удалось сохранить');
  };
}

export function useUpdateEntry(month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      version,
      patch,
    }: {
      id: string;
      version: number;
      patch: { worked?: string; adjustment?: string; comment?: string | null };
    }) => patchEntry(id, version, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: paymentsQueryKey(month) }),
    onError: paymentsErrorHandler(qc, month),
  });
}

export function useChangeStatus(month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version, to }: { id: string; version: number; to: string }) =>
      changeStatus(id, version, to),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: paymentsQueryKey(month) });
      qc.invalidateQueries({ queryKey: entryGuardsQueryKey(vars.id) });
    },
    onError: paymentsErrorHandler(qc, month),
  });
}

export function useDeferEntry(month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      version,
      deferredToMonth,
    }: {
      id: string;
      version: number;
      deferredToMonth: string;
    }) => deferEntry(id, version, deferredToMonth),
    onSuccess: () => qc.invalidateQueries({ queryKey: paymentsQueryKey(month) }),
    onError: paymentsErrorHandler(qc, month),
  });
}

export function useUndeferEntry(month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) => undeferEntry(id, version),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: paymentsQueryKey(month) });
      toast.success('Отсрочка снята');
    },
    onError: paymentsErrorHandler(qc, month),
  });
}
