/**
 * Shared test harness (payroll-cjl). `renderWithProviders` wires the providers the
 * shell components need — a fresh TanStack QueryClient (retries off) and the
 * SidebarProvider — without a live router or real API. The router (`Link`,
 * `useRouterState`) is mocked per-spec via `vi.mock('@tanstack/react-router')`.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type RenderOptions, render } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { SidebarProvider } from '@/components/ui/sidebar';

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

export function renderWithProviders(
  ui: ReactElement,
  options?: { withSidebar?: boolean } & Omit<RenderOptions, 'wrapper'>
) {
  const { withSidebar = true, ...rest } = options ?? {};
  const client = makeQueryClient();

  function Wrapper({ children }: { children: ReactNode }) {
    const inner = withSidebar ? <SidebarProvider>{children}</SidebarProvider> : children;
    return <QueryClientProvider client={client}>{inner}</QueryClientProvider>;
  }

  return render(ui, { wrapper: Wrapper, ...rest });
}
