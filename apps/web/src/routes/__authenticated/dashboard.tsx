import { createFileRoute } from '@tanstack/react-router';
import { useSession } from '@/lib/auth-client';

export const Route = createFileRoute('/__authenticated/dashboard')({
  component: Dashboard,
});

function Dashboard() {
  const { data: session } = useSession();

  return (
    <div className="p-6 space-y-2">
      <h1 className="text-3xl font-bold tracking-tight">
        Welcome{session?.user.name ? `, ${session.user.name}` : ''}!
      </h1>
      <p className="text-muted-foreground">You're signed in. Start building your app here.</p>
    </div>
  );
}
