import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/ui/logo';
import { getSession } from '@/lib/auth-client';

/**
 * Public landing for «Payroll Inc». The product is invite-only (accounts are
 * created via an invite link, not public sign-up), so the only call to action is
 * «Войти» → /login; there is no /register link here. Authenticated visitors are
 * redirected straight to their dashboard.
 */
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
      <Logo size="lg" />
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Расчёт выплат разработчикам</h1>
      <p className="max-w-md text-muted-foreground">
        Внутренняя система Payroll Inc для кураторов, финансового директора и документооборота:
        тарифы, таймшиты, своды и закрывающие документы — в одном месте.
      </p>
      <div className="flex items-center gap-3">
        <Button asChild>
          <Link to="/login" search={{ redirect: '/dashboard' }}>
            Войти
          </Link>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Доступ только по приглашению. Обратитесь к администратору за ссылкой-инвайтом.
      </p>
    </div>
  );
}
