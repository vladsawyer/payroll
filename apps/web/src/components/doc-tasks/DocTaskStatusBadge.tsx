import { BadgeCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

/**
 * Shared status / readiness / EDO badges for the closing-docs views (payroll-icw,
 * extended by payroll-58y). The «success/green» reads come from the VIOLET
 * `--primary` token (NOT a hardcoded emerald) so they stay theme-driven.
 */

/** Format an `edo_signed_at` date (a DATE, not timestamp) as dd.MM.yyyy ru-RU. */
function formatEdoDate(date: string | null): string {
  if (!date) return '—';
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC' }).format(d);
}

export function DocTaskStatusBadge({ status }: { status: 'pending' | 'done' }) {
  if (status === 'done') {
    return (
      <Badge variant="outline" className="border-primary/40 text-primary">
        <span className="size-1.5 rounded-full bg-primary" aria-hidden />
        Сформированы
      </Badge>
    );
  }
  return (
    <Badge variant="secondary">
      <span className="size-1.5 rounded-full bg-muted-foreground/60" aria-hidden />В работе
    </Badge>
  );
}

export function DocReadyBadge({ docReady }: { docReady: 'not_ready' | 'ready' }) {
  if (docReady === 'ready') {
    return <Badge variant="default">Готово</Badge>;
  }
  return (
    <Badge variant="outline" className="text-muted-foreground">
      Не готово
    </Badge>
  );
}

/** EDO signature badge (payroll-58y): «ЭДО подписано {date}». */
export function EdoSignedBadge({ edoSignedAt }: { edoSignedAt: string | null }) {
  return (
    <Badge variant="outline" className="border-primary/40 text-primary">
      <BadgeCheck className="size-3" aria-hidden />
      ЭДО подписано {formatEdoDate(edoSignedAt)}
    </Badge>
  );
}
