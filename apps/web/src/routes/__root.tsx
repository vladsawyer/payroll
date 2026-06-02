import { createRootRoute, Outlet, useRouterState } from '@tanstack/react-router';
import { Header } from '@/components/header';
import { Toaster } from '@/components/ui/sonner';

/**
 * The public marketing routes that keep the boilerplate `<Header/>`. Every other
 * route is authenticated and renders inside the sidebar shell (payroll-cjl),
 * which owns its own chrome — so the marketing header must NOT double-render
 * there.
 */
const PUBLIC_PATHS = new Set([
  '/',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/invite/accept',
]);

/**
 * True for the public marketing/auth routes that keep the boilerplate `<Header/>`.
 * Authenticated routes return false so the marketing header never double-renders
 * on top of the sidebar shell.
 */
export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.has(pathname);
}

function RootLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const showHeader = isPublicPath(pathname);

  return (
    <div className="min-h-screen bg-background">
      {showHeader ? <Header /> : null}
      <main>
        <Outlet />
      </main>
      {/* Action-level feedback channel (role/ban/delete/invite toasts), F-03. */}
      <Toaster richColors position="top-right" />
    </div>
  );
}

export const Route = createRootRoute({
  component: RootLayout,
});
