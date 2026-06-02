import { type Role, roleLabel, type UserListItem } from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { Ban, MoreHorizontal, Trash2, UserCheck, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  ApiError,
  createInvite,
  deleteUser,
  listUsers,
  setUserBanned,
  updateUserRole,
} from '@/lib/api';
import { getSession } from '@/lib/auth-client';

const ROLES: Role[] = ['curator', 'fd', 'docrole'];
// Stable keys for the loading skeleton (avoids array-index keys).
const SKELETON_ROWS = ['s1', 's2', 's3', 's4', 's5', 's6'];
const SKELETON_COLS = ['name', 'email', 'role', 'status', 'actions'];

export const Route = createFileRoute('/__authenticated/admin/users')({
  beforeLoad: async () => {
    // FD-only: redirect non-FD to /dashboard (no table flash).
    const session = await getSession();
    if (session.data?.user?.role !== 'fd') {
      throw redirect({ to: '/dashboard' });
    }
  },
  component: AdminUsers,
});

function AdminUsers() {
  const qc = useQueryClient();
  const [selfId, setSelfId] = useState<string | undefined>();

  // Resolve the current FD id once for self-protection on the UI controls.
  if (selfId === undefined) {
    getSession().then((s) => setSelfId(s.data?.user?.id ?? ''));
  }

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: listUsers,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['users'] });

  const roleMutation = useMutation({
    mutationFn: ({ id, role }: { id: string; role: Role }) => updateUserRole(id, role),
    onSuccess: () => {
      toast.success('Роль обновлена');
      invalidate();
    },
    onError: () => toast.error('Не удалось изменить роль'),
  });

  const banMutation = useMutation({
    mutationFn: ({ id, banned, banReason }: { id: string; banned: boolean; banReason?: string }) =>
      setUserBanned(id, banned, banReason),
    onSuccess: (_d, v) => {
      toast.success(v.banned ? 'Пользователь отключён' : 'Пользователь включён');
      invalidate();
    },
    onError: () => toast.error('Не удалось изменить статус'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteUser(id),
    onSuccess: () => {
      toast.success('Пользователь удалён');
      invalidate();
    },
    onError: (err: unknown) => {
      // 422 curator-reference: surface the exact server message.
      toast.error(err instanceof ApiError ? err.message : 'Не удалось удалить пользователя');
    },
  });

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Пользователи</h1>
          <p className="text-muted-foreground">Управление доступом и ролями</p>
        </div>
        <InviteDialog onInvited={invalidate} />
      </div>

      {usersQuery.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between">
            Не удалось загрузить список пользователей.
            <Button variant="outline" size="sm" onClick={() => usersQuery.refetch()}>
              Повторить
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Имя</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Роль</TableHead>
                <TableHead>Статус</TableHead>
                <TableHead className="text-right">Действия</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {usersQuery.isLoading
                ? SKELETON_ROWS.map((rowKey) => (
                    <TableRow key={rowKey}>
                      {SKELETON_COLS.map((colKey) => (
                        <TableCell key={`${rowKey}-${colKey}`}>
                          <Skeleton className="h-6 w-full" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                : usersQuery.data?.users.map((u) => (
                    <UserRow
                      key={u.id}
                      user={u}
                      isSelf={u.id === selfId}
                      onRoleChange={(role) => roleMutation.mutate({ id: u.id, role })}
                      onBanToggle={(banned, reason) =>
                        banMutation.mutate({ id: u.id, banned, banReason: reason })
                      }
                      onDelete={() => deleteMutation.mutate(u.id)}
                    />
                  ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function UserRow({
  user,
  isSelf,
  onRoleChange,
  onBanToggle,
  onDelete,
}: {
  user: UserListItem;
  isSelf: boolean;
  onRoleChange: (role: Role) => void;
  onBanToggle: (banned: boolean, reason?: string) => void;
  onDelete: () => void;
}) {
  const [banOpen, setBanOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const disabled = user.banned || user.deletedAt != null;

  return (
    <TableRow className={disabled ? 'text-muted-foreground' : undefined}>
      <TableCell>{user.name}</TableCell>
      <TableCell className="text-muted-foreground">{user.email}</TableCell>
      <TableCell>
        <Select value={user.role} onValueChange={(v) => onRoleChange(v as Role)} disabled={isSelf}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.map((r) => (
              <SelectItem key={r} value={r}>
                {roleLabel(r)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell>
        {disabled ? (
          <Badge variant="destructive">Отключён</Badge>
        ) : (
          <Badge variant="secondary">Активен</Badge>
        )}
      </TableCell>
      <TableCell className="text-right">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" disabled={isSelf}>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {user.banned ? (
              <DropdownMenuItem onClick={() => onBanToggle(false)}>
                <UserCheck className="h-4 w-4 mr-2" /> Включить
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => setBanOpen(true)}>
                <Ban className="h-4 w-4 mr-2" /> Отключить
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="h-4 w-4 mr-2" /> Удалить
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>

      <BanDialog
        open={banOpen}
        onOpenChange={setBanOpen}
        onConfirm={(reason) => {
          onBanToggle(true, reason);
          setBanOpen(false);
        }}
      />
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить пользователя?</AlertDialogTitle>
            <AlertDialogDescription>
              Если пользователь не связан как куратор, он будет помечен как удалённый.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                onDelete();
                setDeleteOpen(false);
              }}
            >
              Удалить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TableRow>
  );
}

function BanDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onConfirm: (reason?: string) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Отключить пользователя?</AlertDialogTitle>
          <AlertDialogDescription>
            Пользователь не сможет войти, активные сессии будут завершены.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <Label htmlFor="ban-reason">Причина (необязательно)</Label>
          <Input
            id="ban-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Причина отключения"
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Отмена</AlertDialogCancel>
          <AlertDialogAction onClick={() => onConfirm(reason || undefined)}>
            Отключить
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function InviteDialog({ onInvited }: { onInvited: () => void }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () => createInvite({ email, role: role as Role }),
    onSuccess: () => {
      toast.success(`Приглашение отправлено на ${email}`);
      setOpen(false);
      setEmail('');
      setRole('');
      setError('');
      onInvited();
    },
    onError: (err: unknown) => {
      setError(
        err instanceof ApiError && err.status === 422
          ? 'Пользователь с таким email уже существует или данные неверны'
          : 'Не удалось отправить приглашение'
      );
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}>
        <UserPlus className="h-4 w-4 mr-2" /> Пригласить пользователя
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Пригласить пользователя</DialogTitle>
          <DialogDescription>
            Отправим ссылку-приглашение на email. Срок действия — 7 дней.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError('');
            if (!role) {
              setError('Выберите роль');
              return;
            }
            mutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor="invite-email">Email</Label>
            <Input
              id="invite-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="email@example.com"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="invite-role">Роль</Label>
            <Select value={role} onValueChange={(v) => setRole(v as Role)}>
              <SelectTrigger id="invite-role">
                <SelectValue placeholder="Выберите роль" />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {roleLabel(r)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Отмена
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? 'Отправляем...' : 'Отправить приглашение'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
