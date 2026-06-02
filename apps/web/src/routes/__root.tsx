import { createRootRoute, Outlet } from '@tanstack/react-router';
import { Header } from '@/components/header';
import { Toaster } from '@/components/ui/sonner';

export const Route = createRootRoute({
  component: () => (
    <div className="min-h-screen bg-background">
      <Header />
      <main>
        <Outlet />
      </main>
      {/* Action-level feedback channel (role/ban/delete/invite toasts), F-03. */}
      <Toaster richColors position="top-right" />
    </div>
  ),
});
