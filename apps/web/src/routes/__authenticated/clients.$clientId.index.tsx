import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import {
  CalendarClock,
  FolderKanban,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  SearchX,
  Tag,
  Trash2,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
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
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiError } from '@/lib/api';
import {
  type ClientRole,
  type CreateClientBody,
  type CreateRoleBody,
  clientKeys,
  createClientRole,
  deleteClient,
  deleteClientRole,
  getClient,
  listClientRoles,
  updateClient,
  updateClientRole,
} from '@/lib/api/clients';
import { listProjects, type Project, projectKeys } from '@/lib/api/projects';
import { formatRate, formatRateType } from '@/lib/format';
import { ClientFormDialog } from './clients.index';

export const Route = createFileRoute('/__authenticated/clients/$clientId/')({
  component: ClientCardPage,
});

function ClientCardPage() {
  const { clientId } = Route.useParams();
  const navigate = Route.useNavigate();
  const qc = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: clientKeys.detail(clientId),
    queryFn: () => getClient(clientId),
  });

  const editMut = useMutation({
    mutationFn: (body: CreateClientBody) => updateClient(clientId, body),
    onSuccess: () => {
      toast.success('Заказчик сохранён');
      qc.invalidateQueries({ queryKey: clientKeys.detail(clientId) });
      qc.invalidateQueries({ queryKey: clientKeys.list() });
      setEditOpen(false);
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : 'Не удалось сохранить'),
  });

  const deleteMut = useMutation({
    mutationFn: () => deleteClient(clientId),
    onSuccess: () => {
      toast.success('Заказчик удалён');
      qc.invalidateQueries({ queryKey: clientKeys.list() });
      navigate({ to: '/clients' });
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError && err.status === 422) setDeleteError(err.message);
      else toast.error('Не удалось удалить заказчика');
    },
  });

  if (query.isLoading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <EmptyState icon={SearchX} title="Заказчик не найден" />
        <Button variant="outline" asChild>
          <Link to="/clients">К списку заказчиков</Link>
        </Button>
      </div>
    );
  }

  const client = query.data;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink asChild>
              <Link to="/clients">Заказчики</Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{client.name}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {client.name}
            {client.defaultCurrency ? (
              <Badge variant="secondary">{client.defaultCurrency}</Badge>
            ) : null}
          </span>
        }
        description={client.description ?? undefined}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/clients/$clientId/timesheet" params={{ clientId }}>
                <CalendarClock className="size-4" /> Таймшит
              </Link>
            </Button>
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="size-4" /> Редактировать
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setDeleteError(null);
                setDeleteOpen(true);
              }}
            >
              <Trash2 className="size-4" /> Удалить
            </Button>
          </>
        }
      />

      <Tabs defaultValue="info">
        <TabsList className="grid grid-cols-4 w-full max-w-2xl">
          <TabsTrigger value="info">Информация</TabsTrigger>
          <TabsTrigger value="projects">Проекты</TabsTrigger>
          <TabsTrigger value="team">Команда</TabsTrigger>
          <TabsTrigger value="roles">Роли заказчика</TabsTrigger>
        </TabsList>

        <TabsContent value="info">
          <Card>
            <CardContent className="pt-6">
              <dl className="grid grid-cols-[160px_1fr] gap-y-2 text-sm">
                <dt className="text-muted-foreground">Название</dt>
                <dd>{client.name}</dd>
                <dt className="text-muted-foreground">Валюта по умолчанию</dt>
                <dd>{client.defaultCurrency ?? '—'}</dd>
                <dt className="text-muted-foreground">Описание</dt>
                <dd>{client.description ?? '—'}</dd>
              </dl>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="projects">
          <ClientProjectsTab clientId={clientId} clientCurrency={client.defaultCurrency} />
        </TabsContent>

        <TabsContent value="team">
          <EmptyState
            icon={Users}
            title="Команда"
            description="Участники видны на карточках проектов заказчика."
          />
        </TabsContent>

        <TabsContent value="roles">
          <ClientRolesTab clientId={clientId} clientCurrency={client.defaultCurrency} />
        </TabsContent>
      </Tabs>

      <ClientFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        pending={editMut.isPending}
        initial={client}
        onSubmit={(body) => editMut.mutate(body)}
      />

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить заказчика «{client.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Он скроется из активных списков, история сохранится.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError ? (
            <Alert variant="destructive">
              <AlertDescription>{deleteError}</AlertDescription>
            </Alert>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                deleteMut.mutate();
              }}
            >
              Удалить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ---- «Проекты» tab (payroll-ymx fills this TabsContent) ----------------- */
function ClientProjectsTab({ clientId }: { clientId: string; clientCurrency: string | null }) {
  const query = useQuery({
    queryKey: projectKeys.list(clientId),
    queryFn: () => listProjects(clientId),
  });
  const projects = query.data?.projects ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Проекты заказчика</h3>
        <Button size="sm" asChild>
          <Link to="/projects" search={{ clientId }}>
            <Plus className="size-4" /> Добавить проект
          </Link>
        </Button>
      </div>
      {query.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : projects.length === 0 ? (
        <EmptyState icon={FolderKanban} title="У заказчика нет проектов" />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Название</TableHead>
                <TableHead>Подпроекты</TableHead>
                <TableHead>Описание</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map((p: Project) => (
                <TableRow key={p.id} className="hover:bg-muted/50">
                  <TableCell className="font-medium">
                    <Link
                      to="/projects/$projectId"
                      params={{ projectId: p.id }}
                      className="hover:underline"
                    >
                      {p.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="tabular-nums">
                      {p.subprojects.length}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-xs truncate text-muted-foreground">
                    {p.description ?? '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

/* ---- «Роли заказчика» tab (payroll-7lo owns this) ----------------------- */
function ClientRolesTab({
  clientId,
  clientCurrency,
}: {
  clientId: string;
  clientCurrency: string | null;
}) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: clientKeys.roles(clientId),
    queryFn: () => listClientRoles(clientId),
  });
  const [formOpen, setFormOpen] = useState(false);
  const [editRole, setEditRole] = useState<ClientRole | null>(null);
  const [deleteRole, setDeleteRole] = useState<ClientRole | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: clientKeys.roles(clientId) });

  const createMut = useMutation({
    mutationFn: (body: CreateRoleBody) => createClientRole(clientId, body),
    onSuccess: () => {
      toast.success('Роль сохранена');
      invalidate();
      setFormOpen(false);
    },
  });

  const updateMut = useMutation({
    mutationFn: ({ roleId, body }: { roleId: string; body: Partial<CreateRoleBody> }) =>
      updateClientRole(clientId, roleId, body),
    onSuccess: () => {
      toast.success('Роль сохранена');
      invalidate();
      setFormOpen(false);
      setEditRole(null);
    },
  });

  const deleteMut = useMutation({
    mutationFn: (roleId: string) => deleteClientRole(clientId, roleId),
    onSuccess: () => {
      toast.success('Роль удалена');
      invalidate();
      setDeleteRole(null);
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError && err.status === 422) setDeleteError(err.message);
      else toast.error('Не удалось удалить роль');
    },
  });

  const roles = query.data?.roles ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Тарифы по ролям</h3>
        <Button
          size="sm"
          onClick={() => {
            setEditRole(null);
            setFormOpen(true);
          }}
        >
          <Plus className="size-4" /> Добавить роль
        </Button>
      </div>

      {query.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : roles.length === 0 ? (
        <EmptyState
          icon={Tag}
          title="Тарифы не заданы"
          description="Добавьте роль и ставку, чтобы назначать участников."
          action={
            <Button
              onClick={() => {
                setEditRole(null);
                setFormOpen(true);
              }}
            >
              <Plus className="size-4" /> Добавить роль
            </Button>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Роль</TableHead>
                <TableHead>Тип ставки</TableHead>
                <TableHead className="text-right">Ставка</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {roles.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{r.roleName}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{formatRateType(r.rateType)}</Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatRate(r.rate, r.currency)}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-8">
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onClick={() => {
                            setEditRole(r);
                            setFormOpen(true);
                          }}
                        >
                          Редактировать
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="text-destructive"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteRole(r);
                          }}
                        >
                          Удалить
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <RoleFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        initial={editRole}
        defaultCurrency={clientCurrency ?? 'USD'}
        pending={createMut.isPending || updateMut.isPending}
        error={
          (createMut.error ?? updateMut.error) instanceof ApiError
            ? (createMut.error ?? (updateMut.error as ApiError)).message
            : null
        }
        onSubmit={(body) => {
          if (editRole) updateMut.mutate({ roleId: editRole.id, body });
          else createMut.mutate(body);
        }}
      />

      <AlertDialog open={deleteRole !== null} onOpenChange={(v) => !v && setDeleteRole(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить роль «{deleteRole?.roleName}»?</AlertDialogTitle>
            <AlertDialogDescription>Действие необратимо.</AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError ? (
            <Alert variant="destructive">
              <AlertDescription>{deleteError}</AlertDescription>
            </Alert>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (deleteRole) deleteMut.mutate(deleteRole.id);
              }}
            >
              Удалить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function RoleFormDialog({
  open,
  onOpenChange,
  initial,
  defaultCurrency,
  pending,
  error,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initial: ClientRole | null;
  defaultCurrency: string;
  pending: boolean;
  error: string | null;
  onSubmit: (body: CreateRoleBody) => void;
}) {
  const [roleName, setRoleName] = useState('');
  const [rateType, setRateType] = useState<CreateRoleBody['rate_type']>('daily');
  const [rate, setRate] = useState('');
  const [currency, setCurrency] = useState(defaultCurrency);

  useEffect(() => {
    if (open) {
      setRoleName(initial?.roleName ?? '');
      setRateType((initial?.rateType as CreateRoleBody['rate_type']) ?? 'daily');
      setRate(initial?.rate ?? '');
      setCurrency(initial?.currency ?? defaultCurrency);
    }
  }, [open, initial, defaultCurrency]);

  const valid = roleName.trim() && /^\d+(\.\d{1,4})?$/.test(rate) && /^[A-Za-z]{3}$/.test(currency);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{initial ? 'Редактировать роль' : 'Новая роль'}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            onSubmit({
              role_name: roleName.trim(),
              rate_type: rateType,
              rate,
              currency: currency.toUpperCase(),
            });
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="role-name">Название роли</Label>
            <Input id="role-name" value={roleName} onChange={(e) => setRoleName(e.target.value)} />
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </div>
          <div className="space-y-2">
            <Label>Тип ставки</Label>
            <Select
              value={rateType}
              onValueChange={(v) => setRateType(v as CreateRoleBody['rate_type'])}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="daily">в день</SelectItem>
                <SelectItem value="hourly">в час</SelectItem>
                <SelectItem value="monthly">в месяц</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="role-rate">Ставка</Label>
              <Input
                id="role-rate"
                inputMode="decimal"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="role-currency">Валюта</Label>
              <Input
                id="role-currency"
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Отмена
            </Button>
            <Button type="submit" disabled={!valid || pending}>
              {pending ? <Loader2 className="size-4 animate-spin" /> : null} Сохранить
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
