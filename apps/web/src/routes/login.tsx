import { createFileRoute, Link, redirect, useNavigate, useSearch } from '@tanstack/react-router';
import { Eye, EyeOff, Lock, Mail } from 'lucide-react';
import { useState } from 'react';
import { AppleIcon } from '@/assets/apple-icon';
import { GoogleIcon } from '@/assets/google-icon';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { getSession, signIn } from '@/lib/auth-client';
import { defaultLandingForRole, rateLimitMessage } from '@/lib/role-landing';

const DEFAULT_REDIRECT = '/dashboard';

export const Route = createFileRoute('/login')({
  beforeLoad: async () => {
    const session = await getSession();
    if (session.data) {
      throw redirect({
        to: '/dashboard',
      });
    }
  },
  component: Login,
  validateSearch: (search: Record<string, unknown>) => ({
    redirect: (search.redirect as string) || DEFAULT_REDIRECT,
  }),
});

function Login() {
  const navigate = useNavigate();
  const { redirect } = useSearch({ from: '/login' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    // better-auth resolves with an `{ error }` shape (it does not throw on a
    // failed sign-in), so we must inspect the result rather than rely on catch.
    const { data, error: signInError } = await signIn.email({ email, password });

    if (signInError) {
      if (signInError.status === 429) {
        // The 429 carries Retry-After; better-auth surfaces headers on the
        // underlying fetch error. Fall back to the generic minutes message.
        const retryAfter = Number(
          (signInError as { headers?: Headers }).headers?.get?.('Retry-After')
        );
        setError(rateLimitMessage(Number.isFinite(retryAfter) ? retryAfter : null));
      } else {
        setError('Неверный email или пароль');
      }
      setIsLoading(false);
      return;
    }

    // Prefer an explicit deep-link redirect; otherwise land per role.
    const role = data?.user?.role as string | undefined;
    const dest = redirect !== DEFAULT_REDIRECT ? redirect : defaultLandingForRole(role);
    navigate({ to: dest });
    setIsLoading(false);
  };

  const handleGoogleSignIn = async () => {
    setIsLoading(true);
    setError('');
    try {
      await signIn.social({
        provider: 'google',
        callbackURL: redirect,
      });
    } catch {
      setError('Не удалось войти через Google');
    } finally {
      setIsLoading(false);
    }
  };

  const handleAppleSignIn = async () => {
    setIsLoading(true);
    setError('');
    try {
      await signIn.social({
        provider: 'apple',
        callbackURL: redirect,
      });
    } catch {
      setError('Не удалось войти через Apple');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-md">
        <Card className="shadow-xl">
          <CardHeader className="space-y-1 text-center">
            <CardTitle className="text-2xl font-semibold text-foreground">С возвращением</CardTitle>
            <CardDescription>Войдите в свою учётную запись, чтобы продолжить</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <Button
                variant="outline"
                className="w-full h-11"
                onClick={handleGoogleSignIn}
                disabled={isLoading}
              >
                <GoogleIcon className="w-5 h-5 mr-2" />
                Войти через Google
              </Button>
              <Button
                variant="outline"
                className="w-full h-11"
                onClick={handleAppleSignIn}
                disabled={isLoading}
              >
                <AppleIcon className="w-5 h-5 mr-2" />
                Войти через Apple
              </Button>
            </div>

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <Separator className="w-full" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-background px-2 text-muted-foreground">
                  или войдите по email
                </span>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-sm font-medium">
                  Email
                </Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="email"
                    type="email"
                    placeholder="Введите ваш email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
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
                    placeholder="Введите пароль"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="pl-10 pr-10 h-11"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-3 h-4 w-4 text-muted-foreground hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <input
                    id="remember"
                    type="checkbox"
                    className="h-4 w-4 text-primary focus:ring-primary border-input rounded"
                  />
                  <Label htmlFor="remember" className="text-sm text-muted-foreground">
                    Запомнить меня
                  </Label>
                </div>
                <Button variant="link" asChild className="p-0 h-auto">
                  <Link to="/forgot-password">Забыли пароль?</Link>
                </Button>
              </div>

              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <Button type="submit" className="w-full h-11" disabled={isLoading}>
                {isLoading ? 'Вход...' : 'Войти'}
              </Button>
            </form>

            <div className="text-center text-sm text-muted-foreground">
              Нет учётной записи?{' '}
              <Button variant="link" asChild className="p-0 h-auto">
                <Link to="/register">Зарегистрироваться</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
