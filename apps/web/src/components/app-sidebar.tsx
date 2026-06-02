import type { Role } from '@payrollinc/shared';
import { Link, useRouterState } from '@tanstack/react-router';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Logo } from '@/components/ui/logo';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/ui/sidebar';
import { defaultLandingForRole, navForRole } from '@/lib/nav';

/**
 * The authenticated app shell's left sidebar (payroll-cjl). Renders the branded
 * «Payroll Inc» header, a single per-role nav group with active-route highlight,
 * and a footer user-identity block. Built entirely from the shadcn `sidebar`
 * primitive — collapsible to an icon rail (tooltips show the labels collapsed).
 *
 * Active highlight: an item is lit when the current pathname equals its `to` or
 * is a child of it (`startsWith(to + '/')`), so child routes keep the parent lit.
 * The `Link` `to` is a plain string (cast for the typed router) — one nav target
 * (`/timesheet`) is a later epic's route.
 */

const GROUP_LABEL: Record<Role, string> = {
  curator: 'Управление',
  fd: 'Финансы',
  docrole: 'Документы',
};

export interface AppSidebarProps {
  role: Role;
  user: { name?: string | null; email?: string | null };
}

export function AppSidebar({ role, user }: AppSidebarProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const items = navForRole(role);
  const home = defaultLandingForRole(role);
  const initial = (user.name?.trim()?.charAt(0) ?? 'U').toUpperCase();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <Link
          to={home as never}
          className="flex items-center gap-2 px-1 py-1.5"
          aria-label="Payroll Inc"
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground text-sm font-semibold">
            P
          </span>
          <span className="group-data-[collapsible=icon]:hidden">
            <Logo size="sm" />
          </span>
        </Link>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>{GROUP_LABEL[role]}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {items.map((item) => {
                const Icon = item.icon;
                const isActive = pathname === item.to || pathname.startsWith(`${item.to}/`);
                return (
                  <SidebarMenuItem key={`${item.to}-${item.label}`}>
                    <SidebarMenuButton asChild isActive={isActive} tooltip={item.label}>
                      <Link to={item.to as never}>
                        <Icon />
                        <span>{item.label}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <div className="flex items-center gap-2 px-1 py-1.5">
          <Avatar className="size-7 shrink-0">
            <AvatarFallback className="text-xs">{initial}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 group-data-[collapsible=icon]:hidden">
            <p className="truncate text-sm font-medium leading-tight">
              {user.name || 'Пользователь'}
            </p>
            {user.email ? (
              <p className="truncate text-xs leading-tight text-muted-foreground">{user.email}</p>
            ) : null}
          </div>
        </div>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}
