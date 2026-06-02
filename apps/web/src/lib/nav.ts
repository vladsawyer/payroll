import type { Role } from '@payrollinc/shared';
import {
  Building2,
  Code2,
  Coins,
  FileCheck,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  LayoutDashboard,
  type LucideIcon,
  Receipt,
  Settings2,
  UserSquare,
  Users,
  Wallet,
} from 'lucide-react';

/**
 * Per-role navigation model for the authenticated app shell (payroll-cjl).
 *
 * `to` paths are the REAL routes registered in routeTree.gen.ts so every sidebar
 * link resolves to a non-404 page. The timesheet grid is client-scoped
 * (`/clients/:id/timesheet`), so there is no standalone top-level «Таймшит» item;
 * curators reach it from «Заказчики» → a client card's «Таймшит» button (≤2
 * clicks). Curator gets «Заказчики» (the shared client directory) and DocRole gets
 * «Разработчики» — both pages/APIs already exist.
 *
 * `navForRole` filters by membership (an item may belong to several roles).
 * `defaultLandingForRole` is each role's post-login home, always a route in its
 * own nav; unknown / missing role falls back to `docrole` (rbac.md §2.5).
 */

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: Role[];
}

export const NAV_ITEMS: NavItem[] = [
  // curator
  { to: '/payments', label: 'Выплаты', icon: Wallet, roles: ['curator'] },
  { to: '/clients', label: 'Заказчики', icon: Building2, roles: ['curator'] },
  { to: '/projects', label: 'Проекты', icon: FolderKanban, roles: ['curator'] },
  { to: '/assignments', label: 'Настройка', icon: Settings2, roles: ['curator'] },
  { to: '/doc-tasks', label: 'Документы', icon: FileText, roles: ['curator'] },
  // fd
  { to: '/dashboard', label: 'Дашборд', icon: LayoutDashboard, roles: ['fd'] },
  { to: '/payments/summary', label: 'Свод выплат', icon: FileSpreadsheet, roles: ['fd'] },
  // shared (curator + fd)
  { to: '/reimbursements', label: 'Возмещения', icon: Receipt, roles: ['curator', 'fd'] },
  { to: '/rates', label: 'Параметры', icon: Coins, roles: ['fd'] },
  { to: '/admin/users', label: 'Пользователи', icon: Users, roles: ['fd'] },
  // docrole
  { to: '/doc-tasks', label: 'Закрывающие', icon: FileCheck, roles: ['docrole'] },
  { to: '/performers', label: 'Исполнители', icon: UserSquare, roles: ['docrole'] },
  { to: '/developers', label: 'Разработчики', icon: Code2, roles: ['docrole'] },
  { to: '/contractors', label: 'Плательщики', icon: Building2, roles: ['docrole'] },
];

/** Per-role default landing route (post-login home). */
const DEFAULT_LANDING: Record<Role, string> = {
  curator: '/payments',
  fd: '/dashboard',
  docrole: '/doc-tasks',
};

const ROLES: readonly Role[] = ['curator', 'fd', 'docrole'];

function normalizeRole(role: string | null | undefined): Role {
  return role && (ROLES as readonly string[]).includes(role) ? (role as Role) : 'docrole';
}

/**
 * The nav items visible to a role, in declaration order. For docrole the
 * `/doc-tasks` item is the docrole-specific «Закрывающие» entry (membership
 * filter keeps the curator «Документы» entry out).
 */
export function navForRole(role: Role): NavItem[] {
  return NAV_ITEMS.filter((i) => i.roles.includes(role));
}

/** The role's post-login home; unknown / missing role → docrole home. */
export function defaultLandingForRole(role: string | null | undefined): string {
  return DEFAULT_LANDING[normalizeRole(role)];
}

export type { Role };
