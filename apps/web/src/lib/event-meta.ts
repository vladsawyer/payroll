import type { EventType } from '@payrollinc/shared';
import {
  History,
  KeyRound,
  type LucideIcon,
  MessageSquare,
  TrendingUp,
  UserMinus,
  UserPlus,
} from 'lucide-react';

/**
 * Single source for event-type → Russian label + icon (payroll-w55 owns it) so
 * dfn/i9j-produced events render consistently in the «События» timeline.
 */
export const EVENT_META: Record<EventType, { label: string; icon: LucideIcon }> = {
  onboard: { label: 'Онбординг', icon: UserPlus },
  offboard: { label: 'Офбординг', icon: UserMinus },
  rate_change: { label: 'Смена ставки', icon: TrendingUp },
  note: { label: 'Заметка', icon: MessageSquare },
  access: { label: 'Доступ', icon: KeyRound },
};

export const FALLBACK_EVENT_ICON: LucideIcon = History;
