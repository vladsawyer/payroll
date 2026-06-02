import type { NotificationListResponse } from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listNotifications, markNotificationRead } from '@/lib/api';

/** TanStack Query key for the role-filtered notifications feed. */
export const NOTIFICATIONS_KEY = ['notifications'] as const;

/** 30-s polling interval (UR-32 — no WebSocket/SSE). */
export const NOTIFICATIONS_POLL_MS = 30_000;

const EMPTY: NotificationListResponse = { items: [], unreadCount: 0 };

/**
 * The notifications bell data hook (F-32 / payroll-qfe). Polls the role-filtered
 * feed every 30 s (UR-32) and exposes a mark-read mutation that invalidates the
 * feed. Degrades gracefully — `items`/`unreadCount` are empty/0 until the first
 * load and on error, so the bell never crashes the shell (it is a peripheral
 * surface). The role is bound server-side (G-06); the client never asks for one.
 */
export function useNotifications() {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: NOTIFICATIONS_KEY,
    queryFn: () => listNotifications(),
    refetchInterval: NOTIFICATIONS_POLL_MS,
  });

  const markRead = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
    },
  });

  const data = query.data ?? EMPTY;

  return {
    items: data.items,
    unreadCount: data.unreadCount,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
    markRead,
  };
}
