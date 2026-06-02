/**
 * AppSidebar render tests (payroll-cjl). The TanStack router is mocked so `Link`
 * renders a plain `<a href={to}>` and `useRouterState` returns a controllable
 * pathname — the sidebar's active-route highlight is driven from that.
 */
import type { Role } from '@payrollinc/shared';
import { screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/utils';

let mockPathname = '/payments';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
    select({ location: { pathname: mockPathname } }),
}));

import { AppSidebar } from './app-sidebar';

afterEach(() => {
  mockPathname = '/payments';
});

/**
 * Render the sidebar for a role. Passing `role` via a variable (not a JSX string
 * literal) sidesteps biome's `useValidAriaRole` false positive — it would
 * otherwise mistake the component's domain `role` prop for an ARIA role.
 */
function renderSidebar(role: Role, name = 'И') {
  return renderWithProviders(<AppSidebar role={role} user={{ name }} />);
}

describe('AppSidebar nav rendering', () => {
  it('renders the curator nav (6 items) as links', () => {
    renderSidebar('curator', 'Иван Петров');
    // menu items render inside SidebarMenuButton -> <a>; count the 6 nav links
    const menuItems = document.querySelectorAll('[data-sidebar="menu-item"]');
    expect(menuItems.length).toBe(6);
    expect(screen.getByText('Выплаты')).toBeInTheDocument();
    expect(screen.getByText('Заказчики')).toBeInTheDocument();
    expect(screen.queryByText('Дашборд')).toBeNull();
  });

  it('renders the fd nav (5 items), not curator items', () => {
    renderSidebar('fd', 'ФД');
    expect(screen.getByText('Дашборд')).toBeInTheDocument();
    expect(screen.getByText('Свод выплат')).toBeInTheDocument();
    expect(screen.getByText('Пользователи')).toBeInTheDocument();
    expect(screen.queryByText('Выплаты')).toBeNull();
  });

  it('renders the docrole nav (4 items)', () => {
    renderSidebar('docrole', 'Док');
    const menuItems = document.querySelectorAll('[data-sidebar="menu-item"]');
    expect(menuItems.length).toBe(4);
    expect(screen.getByText('Закрывающие')).toBeInTheDocument();
    expect(screen.getByText('Исполнители')).toBeInTheDocument();
    expect(screen.getByText('Разработчики')).toBeInTheDocument();
    expect(screen.getByText('Плательщики')).toBeInTheDocument();
    expect(screen.queryByText('Выплаты')).toBeNull();
  });
});

describe('AppSidebar active highlight', () => {
  it('lights exactly one item for the current route', () => {
    mockPathname = '/payments';
    renderSidebar('curator');
    const active = document.querySelectorAll('[data-active="true"]');
    expect(active.length).toBe(1);
    expect(active[0].textContent).toContain('Выплаты');
  });

  it('keeps the parent lit on a child route', () => {
    mockPathname = '/payments/123';
    renderSidebar('curator');
    const active = document.querySelectorAll('[data-active="true"]');
    expect(active.length).toBe(1);
    expect(active[0].textContent).toContain('Выплаты');
  });
});

describe('AppSidebar header + footer', () => {
  it('renders the «Payroll Inc» wordmark linking to the role home', () => {
    renderSidebar('curator');
    expect(screen.getByText(/Payroll Inc/)).toBeInTheDocument();
    const brandLink = screen.getByText(/Payroll Inc/).closest('a');
    expect(brandLink).toHaveAttribute('href', '/payments');
  });

  it('shows the user identity in the footer', () => {
    renderSidebar('curator', 'Иван Петров');
    expect(screen.getByText('Иван Петров')).toBeInTheDocument();
    // avatar fallback = first letter
    expect(screen.getByText('И')).toBeInTheDocument();
  });
});
