import type { Notification } from '@payrollinc/shared';
import { formatDistanceToNow } from 'date-fns';
import { ru } from 'date-fns/locale';
import { Bell, Inbox } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { useNotifications } from '@/hooks/use-notifications';
import { cn } from '@/lib/utils';

/**
 * Notification bell (F-32 / payroll-qfe). A ghost icon button with a conditional
 * unread badge (shown ONLY when unreadCount > 0, UR-32), bound to the 30-s
 * polling `useNotifications` hook. The Popover holds the role-filtered feed
 * (newest-first); the role is bound server-side (G-06) — there is no role
 * selector. Clicking an item optimistically marks it read and keeps the popover
 * open. Self-contained: returns sensible empty/0 state with no shell dependency
 * (the app shell drops this into its top bar — payroll-0tg).
 */
export function NotificationBell() {
  const { items, unreadCount, isLoading, isError, refetch, markRead } = useNotifications();

  const onItemClick = (n: Notification) => {
    if (n.readAt) return; // already read — idempotent no-op
    markRead.mutate(n.id, {
      onError: () => toast.error('Не удалось отметить уведомление прочитанным'),
    });
  };

  const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label="Уведомления">
          <Bell className="h-5 w-5" />
          {unreadCount > 0 && (
            <Badge
              className="absolute -top-0.5 -right-0.5 h-5 min-w-5 px-1 rounded-full text-[10px] leading-none flex items-center justify-center"
              aria-label={`${unreadCount} непрочитанных`}
            >
              {badgeLabel}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] p-0" lang="ru">
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <span className="text-sm font-semibold">Уведомления</span>
        </div>
        <ScrollArea className="max-h-[360px]">
          {isLoading ? (
            <NotificationSkeletons />
          ) : isError ? (
            <div className="px-4 py-8 text-center">
              <p className="text-sm text-muted-foreground mb-2">Не удалось загрузить уведомления</p>
              <Button variant="ghost" size="sm" onClick={() => refetch()}>
                Повторить
              </Button>
            </div>
          ) : items.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <Inbox className="h-10 w-10 text-muted-foreground mx-auto mb-2" />
              <p className="text-sm text-muted-foreground">Нет уведомлений</p>
            </div>
          ) : (
            <ul className="divide-y">
              {items.map((n) => (
                <li key={n.id}>
                  <NotificationItem notification={n} onClick={() => onItemClick(n)} />
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

function NotificationItem({
  notification,
  onClick,
}: {
  notification: Notification;
  onClick: () => void;
}) {
  const unread = notification.readAt === null;
  const created = new Date(notification.createdAt);
  const relative = formatDistanceToNow(created, { addSuffix: true, locale: ru });
  const absolute = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(created);

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'w-full text-left px-4 py-3 hover:bg-accent focus-visible:bg-accent transition-colors',
        unread && 'bg-accent/40'
      )}
    >
      <div className="flex gap-3">
        <span
          className={cn(
            'h-2 w-2 rounded-full mt-1.5 shrink-0',
            unread ? 'bg-primary' : 'bg-transparent'
          )}
          aria-hidden
        />
        <div className="min-w-0">
          <p
            className={cn(
              'text-sm line-clamp-2',
              unread ? 'font-medium text-foreground' : 'text-muted-foreground'
            )}
          >
            {notification.message}
          </p>
          <p className="text-xs text-muted-foreground" title={absolute}>
            {relative}
          </p>
        </div>
      </div>
    </button>
  );
}

function NotificationSkeletons() {
  return (
    <ul className="divide-y">
      {Array.from({ length: 4 }).map((_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder list
        <li key={i} className="px-4 py-3">
          <div className="flex gap-3">
            <Skeleton className="h-2 w-2 rounded-full mt-1.5" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-3 w-20" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
