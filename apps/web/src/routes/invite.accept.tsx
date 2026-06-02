import type { InvitePreviewResponse } from '@payrollinc/shared';
import { roleLabel } from '@payrollinc/shared';
import { createFileRoute, Link } from '@tanstack/react-router';
import { AlertCircle, CheckCircle, Eye, EyeOff, Lock, User } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, acceptInvite, previewInvite } from '@/lib/api';
import { defaultLandingForRole } from '@/lib/role-landing';

export const Route = createFileRoute('/invite/accept')({
  component: InviteAccept,
});

type PreviewState =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'invalid'; message: string }
  | { kind: 'ready'; preview: InvitePreviewResponse };

function InviteAccept() {
  const token = new URLSearchParams(window.location.search).get('token');
  const [state, setState] = useState<PreviewState>({ kind: 'loading' });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (!token) {
      setState({ kind: 'missing' });
      return;
    }
    let cancelled = false;
    previewInvite(token)
      .then((preview) => {
        if (!cancelled) setState({ kind: 'ready', preview });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message =
          err instanceof ApiError
            ? 'Срок действия ссылки истёк или она уже использована. Обратитесь к финансовому директору за новым приглашением.'
            : 'Не удалось проверить приглашение.';
        setState({ kind: 'invalid', message });
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    if (password.length < 8) {
      setSubmitError('Пароль должен содержать минимум 8 символов');
      return;
    }
    if (password !== confirm) {
      setSubmitError('Пароли не совпадают');
      return;
    }
    if (!token || state.kind !== 'ready') return;

    setSubmitting(true);
    try {
      const res = await acceptInvite({ token, name, password });
      setSuccess(true);
      // Best-effort redirect to the role landing after a short beat.
      const dest = defaultLandingForRole(res.role);
      setTimeout(() => {
        window.location.href = dest;
      }, 1500);
    } catch (err) {
      setSubmitError(
        err instanceof ApiError && err.status === 422
          ? 'Приглашение уже использовано или истекло.'
          : 'Не удалось создать аккаунт. Попробуйте ещё раз.'
      );
      setSubmitting(false);
    }
  };

  return (
    <div className="flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-md">
        <Card className="shadow-xl">
          {success ? (
            <CardContent className="pt-8 pb-8">
              <div className="text-center">
                <CheckCircle className="w-16 h-16 text-green-600 mx-auto mb-6" />
                <h2 className="text-2xl font-semibold text-foreground mb-4">Аккаунт создан</h2>
                <p className="text-muted-foreground">
                  Добро пожаловать! Сейчас вы будете перенаправлены.
                </p>
              </div>
            </CardContent>
          ) : state.kind === 'missing' ? (
            <CardContent className="pt-8 pb-8 space-y-6">
              <Alert variant="destructive">
                <AlertDescription>Ссылка-приглашение неполная или повреждена.</AlertDescription>
              </Alert>
              <Button variant="ghost" asChild className="w-full">
                <Link to="/login" search={{ redirect: '/dashboard' }}>
                  Перейти ко входу
                </Link>
              </Button>
            </CardContent>
          ) : state.kind === 'invalid' ? (
            <CardContent className="pt-8 pb-8">
              <div className="text-center">
                <AlertCircle className="w-16 h-16 text-destructive mx-auto mb-6" />
                <h2 className="text-2xl font-semibold text-foreground mb-4">
                  Приглашение недействительно
                </h2>
                <p className="text-muted-foreground mb-6">{state.message}</p>
                <Button asChild className="w-full">
                  <Link to="/login" search={{ redirect: '/dashboard' }}>
                    Перейти ко входу
                  </Link>
                </Button>
              </div>
            </CardContent>
          ) : (
            <>
              <CardHeader className="space-y-1 text-center">
                <CardTitle className="text-2xl font-semibold text-foreground">
                  Принятие приглашения
                </CardTitle>
                <CardDescription>Вас пригласили присоединиться к системе</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {state.kind === 'loading' ? (
                  <div className="space-y-4">
                    <Skeleton className="h-16 w-full" />
                    <Skeleton className="h-11 w-full" />
                    <Skeleton className="h-11 w-full" />
                    <Skeleton className="h-11 w-full" />
                  </div>
                ) : (
                  <>
                    <div className="rounded-md border bg-muted p-4 space-y-2 text-sm">
                      <div className="text-muted-foreground">
                        Email: <span className="text-foreground">{state.preview.email}</span>
                      </div>
                      <div className="flex items-center gap-2 text-muted-foreground">
                        Роль: <Badge variant="secondary">{roleLabel(state.preview.role)}</Badge>
                      </div>
                    </div>

                    <form onSubmit={handleSubmit} className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="name" className="text-sm font-medium">
                          Имя
                        </Label>
                        <div className="relative">
                          <User className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="Введите ваше имя"
                            className="pl-10 h-11"
                            required
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="password" className="text-sm font-medium">
                          Пароль
                        </Label>
                        <div className="relative">
                          <Lock className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="password"
                            type={showPassword ? 'text' : 'password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Придумайте пароль"
                            className="pl-10 pr-10 h-11"
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            className="absolute right-3 top-3 h-4 w-4 text-muted-foreground hover:text-foreground"
                          >
                            {showPassword ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="confirm" className="text-sm font-medium">
                          Подтверждение пароля
                        </Label>
                        <div className="relative">
                          <Lock className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="confirm"
                            type={showPassword ? 'text' : 'password'}
                            value={confirm}
                            onChange={(e) => setConfirm(e.target.value)}
                            placeholder="Повторите пароль"
                            className="pl-10 h-11"
                            required
                          />
                        </div>
                      </div>

                      {submitError && (
                        <Alert variant="destructive">
                          <AlertDescription>{submitError}</AlertDescription>
                        </Alert>
                      )}

                      <Button type="submit" className="w-full h-11" disabled={submitting}>
                        {submitting ? 'Создаём аккаунт...' : 'Создать аккаунт'}
                      </Button>
                    </form>
                  </>
                )}
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
