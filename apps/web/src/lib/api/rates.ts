import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, request } from '@/lib/api';

/**
 * Typed client + TanStack Query hooks for «Параметры расчёта» (F-29 /
 * payroll-4r8). Money/FX/spread are string decimals end-to-end (never JS
 * floats). One `ratesQueryKey(month)` factory so every mutation invalidates
 * consistently. The GET payload carries the optimistic-lock `version` token,
 * sent back as `If-Match` on PATCH.
 */

export type RateCurrency = {
  id: string;
  ratesId: string;
  currencyCode: string;
  rate: string;
  nominal: number;
  buy: string;
  sell: string;
};

export type RatesRow = {
  id: string;
  month: string;
  workDays: number;
  lastAutoFetch: string | null;
  updatedAt: string;
};

export type RatesView = {
  rates: RatesRow;
  currencies: RateCurrency[];
  suggestedWorkDays: number | null;
  isRatesReady: boolean;
  version: number;
};

export const ratesQueryKey = (month: string) => ['rates', month] as const;

export type CbrCurrencyOption = { code: string; name: string };

export function getCbrDictionary(): Promise<{ currencies: CbrCurrencyOption[] }> {
  return request<{ currencies: CbrCurrencyOption[] }>('/cbr-currencies');
}

export function useCbrDictionary() {
  return useQuery({ queryKey: ['cbr-dictionary'], queryFn: getCbrDictionary, staleTime: 600_000 });
}

export function getRates(month: string): Promise<RatesView> {
  return request<RatesView>(`/rates/${month}`);
}

export function patchWorkDays(
  month: string,
  workDays: number,
  version: number
): Promise<RatesView> {
  return request<RatesView>(`/rates/${month}`, {
    method: 'PATCH',
    headers: { 'If-Match': String(version) },
    body: JSON.stringify({ work_days: workDays }),
  });
}

export function activateCurrency(month: string, currencyCode: string): Promise<RateCurrency> {
  return request<RateCurrency>(`/rates/${month}/currencies`, {
    method: 'POST',
    body: JSON.stringify({ currency_code: currencyCode }),
  });
}

export type CurrencyPatch = Partial<{ rate: string; nominal: number; buy: string; sell: string }>;

export function updateCurrency(
  month: string,
  code: string,
  patch: CurrencyPatch
): Promise<RateCurrency> {
  return request<RateCurrency>(`/rates/${month}/currencies/${code}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deactivateCurrency(month: string, code: string): Promise<unknown> {
  return request(`/rates/${month}/currencies/${code}`, { method: 'DELETE' });
}

export function fetchCbr(month: string): Promise<RatesView> {
  return request<RatesView>(`/rates/${month}/fetch-cbr`, { method: 'POST' });
}

/* ---- TanStack Query hooks ------------------------------------------------ */

export function useRates(month: string) {
  return useQuery({ queryKey: ratesQueryKey(month), queryFn: () => getRates(month) });
}

export function useUpdateWorkDays(month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ workDays, version }: { workDays: number; version: number }) =>
      patchWorkDays(month, workDays, version),
    onSuccess: (data) => {
      qc.setQueryData(ratesQueryKey(month), data);
      toast.success('Сохранено');
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError && err.status === 409) {
        toast.error('Данные изменились. Обновите страницу.');
        qc.invalidateQueries({ queryKey: ratesQueryKey(month) });
        return;
      }
      toast.error(err instanceof ApiError ? err.message : 'Не удалось сохранить');
    },
  });
}

export function useActivateCurrency(month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (currencyCode: string) => activateCurrency(month, currencyCode),
    onSuccess: (_d, code) => {
      toast.success(`Валюта ${code} добавлена`);
      qc.invalidateQueries({ queryKey: ratesQueryKey(month) });
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : 'Не удалось добавить валюту'),
  });
}

export function useUpdateCurrency(month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ code, patch }: { code: string; patch: CurrencyPatch }) =>
      updateCurrency(month, code, patch),
    onSuccess: () => {
      toast.success('Сохранено');
      qc.invalidateQueries({ queryKey: ratesQueryKey(month) });
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : 'Не удалось сохранить'),
  });
}

export function useDeactivateCurrency(month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => deactivateCurrency(month, code),
    onSuccess: () => {
      toast.success('Валюта убрана');
      qc.invalidateQueries({ queryKey: ratesQueryKey(month) });
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : 'Не удалось убрать валюту'),
  });
}

export function useFetchCbr(month: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => fetchCbr(month),
    onSuccess: (data) => {
      qc.setQueryData(ratesQueryKey(month), data);
      toast.success('Курсы ЦБ загружены');
    },
    onError: (err: unknown) =>
      toast.error(
        err instanceof ApiError ? err.message : 'Не удалось получить курсы ЦБ. Попробуйте позже.'
      ),
  });
}
