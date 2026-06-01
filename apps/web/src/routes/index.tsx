import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { getSession } from '@/lib/auth-client';

export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    const session = await getSession();
    if (session.data) {
      throw redirect({
        to: '/dashboard',
      });
    }
  },
  component: Index,
});

function Index() {
  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-6 px-4 text-center">
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Welcome</h1>
      <p className="max-w-md text-muted-foreground">
        A clean full-stack starter — React, Hono, Drizzle and Better Auth. Start building.
      </p>
      <div className="flex items-center gap-3">
        <Button asChild>
          <Link to="/register">Get Started</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link to="/login" search={{ redirect: '/dashboard' }}>
            Sign In
          </Link>
        </Button>
      </div>
    </div>
  );
}
