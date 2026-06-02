import type { Role } from '@payrollinc/shared';
import {
  Building2,
  CalendarClock,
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
 * `to` paths are the REAL routes registered in routeTree.gen.ts so the sidebar
 * links resolve (e.g. `/payments/summary`, `/admin/users`). The lone exception is
 * `/timesheet` (curator), whose standalone route is a later epic — it is rendered
 * via the string-accepting NavLink wrapper so it doesn't break the typed router
 * until its route lands.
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
  // curator (route lands in a later epic — string `to`)
  { to: '/timesheet', label: 'Таймшит', icon: CalendarClock, roles: ['curator'] },
  // docrole
  { to: '/doc-tasks', label: 'Закрывающие', icon: FileCheck, roles: ['docrole'] },
  { to: '/performers', label: 'Исполнители', icon: UserSquare, roles: ['docrole'] },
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
