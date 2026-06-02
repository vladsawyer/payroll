import { Link, useRouter } from '@tanstack/react-router';
import { LogOut } from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Logo } from '@/components/ui/logo';
import { ModeToggle } from '@/components/ui/theme-toggle';
import { signOut, useSession } from '@/lib/auth-client';
import { currentMonthKey } from '@/lib/payments/format';

export function Header() {
  const { data: session } = useSession();
  const router = useRouter();

  return (
    <header className="border-b bg-background/80 backdrop-blur-sm sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16">
          <div className="flex items-center gap-6">
            <Link to={session ? '/dashboard' : '/'}>
              <Logo size="sm" />
            </Link>
            {session ? (
              <nav className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="text-muted-foreground data-[status=active]:text-foreground data-[status=active]:font-medium"
                >
                  <Link to="/dashboard">Дашборд</Link>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="text-muted-foreground data-[status=active]:text-foreground data-[status=active]:font-medium"
                >
                  <Link to="/clients">Заказчики</Link>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="text-muted-foreground data-[status=active]:text-foreground data-[status=active]:font-medium"
                >
                  <Link to="/projects">Проекты</Link>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="text-muted-foreground data-[status=active]:text-foreground data-[status=active]:font-medium"
                >
                  <Link to="/assignments">Назначения</Link>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="text-muted-foreground data-[status=active]:text-foreground data-[status=active]:font-medium"
                >
                  <Link to="/payments" search={{ month: currentMonthKey() }}>
                    Выплаты
                  </Link>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="text-muted-foreground data-[status=active]:text-foreground data-[status=active]:font-medium"
                >
                  <Link to="/reimbursements">Возмещения</Link>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="text-muted-foreground data-[status=active]:text-foreground data-[status=active]:font-medium"
                >
                  <Link to="/doc-tasks" search={{ month: currentMonthKey() }}>
                    Документы
                  </Link>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="text-muted-foreground data-[status=active]:text-foreground data-[status=active]:font-medium"
                >
                  <Link to="/rates">Параметры расчёта</Link>
                </Button>
              </nav>
            ) : null}
          </div>

          <div className="flex items-center space-x-2">
            <ModeToggle />

            {session ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="relative h-8 w-8 rounded-full">
                    <Avatar className="h-8 w-8">
                      <AvatarFallback>
                        {session.user.name?.charAt(0).toUpperCase() ?? 'U'}
                      </AvatarFallback>
                    </Avatar>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-56" align="end" forceMount>
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y-1">
                      <p className="text-sm font-medium leading-none">
                        {session.user.name || 'User'}
                      </p>
                      <p className="text-xs leading-none text-muted-foreground">
                        {session.user.email}
                      </p>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => {
                      signOut().then(() => {
                        router.navigate({ to: '/login', search: { redirect: '/dashboard' } });
                      });
                    }}
                  >
                    <LogOut className="mr-2 h-4 w-4" />
                    <span>Log out</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <div className="flex items-center space-x-2">
                <Button variant="ghost" asChild>
                  <Link to="/login" search={{ redirect: '/dashboard' }}>
                    Sign In
                  </Link>
                </Button>
                <Button asChild>
                  <Link to="/register">Get Started</Link>
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
