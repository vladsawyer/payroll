/**
 * NotificationBell tests (payroll-cjl). The data hook is mocked so the bell's
 * badge logic (hidden at 0, shown with the count, capped at 99+) and Russian
 * accessible name are asserted without the real notifications API.
 */
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockHook = vi.fn();
vi.mock('@/hooks/use-notifications', () => ({
  useNotifications: () => mockHook(),
}));

import { NotificationBell } from './notification-bell';

function state(over: Partial<ReturnType<typeof base>> = {}) {
  return { ...base(), ...over };
}
function base() {
  return {
    items: [],
    unreadCount: 0,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    markRead: { mutate: vi.fn() },
  };
}

afterEach(() => {
  mockHook.mockReset();
});

describe('NotificationBell badge', () => {
  it('hides the badge when unread = 0', () => {
    mockHook.mockReturnValue(state({ unreadCount: 0 }));
    render(<NotificationBell />);
    expect(screen.getByRole('button', { name: 'Уведомления' })).toBeInTheDocument();
    expect(screen.queryByText(/^\d/)).toBeNull();
  });

  it('shows the count when unread > 0', () => {
    mockHook.mockReturnValue(state({ unreadCount: 3 }));
    render(<NotificationBell />);
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('caps the displayed count at 99+', () => {
    mockHook.mockReturnValue(state({ unreadCount: 150 }));
    render(<NotificationBell />);
    expect(screen.getByText('99+')).toBeInTheDocument();
    expect(screen.queryByText('150')).toBeNull();
  });

  it('renders the bell with a Russian accessible name regardless of count', () => {
    mockHook.mockReturnValue(state({ unreadCount: 0 }));
    render(<NotificationBell />);
    expect(screen.getByRole('button', { name: 'Уведомления' })).toBeInTheDocument();
  });

  it('treats error / loading as no badge, no crash', () => {
    mockHook.mockReturnValue(state({ isError: true, unreadCount: 0 }));
    expect(() => render(<NotificationBell />)).not.toThrow();
    expect(screen.queryByText(/^\d/)).toBeNull();
  });
});
