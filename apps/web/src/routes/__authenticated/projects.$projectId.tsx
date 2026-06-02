import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Loader2, MoreHorizontal, Pencil, Plus, SearchX, Trash2, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { DateField } from '@/components/date-field';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { ProjectReimbursementsTab } from '@/components/reimbursements/project-reimbursements-tab';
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
import { listClientRoles } from '@/lib/api/clients';
import { useDevelopers } from '@/lib/api/developers';
import {
  deleteProject,
  getProjectCard,
  type ProjectCard,
  projectKeys,
  type UpdateProjectBody,
  updateProject,
} from '@/lib/api/projects';
import { type AddMemberBody, addMember, type MemberShell, memberKeys } from '@/lib/api/team';
import { useSession } from '@/lib/auth-client';

export const Route = createFileRoute('/__authenticated/projects/$projectId')({
  component: ProjectCardPage,
});

function ProjectCardPage() {
  const { projectId } = Route.useParams();
  const navigate = Route.useNavigate();
  const qc = useQueryClient();
  const [deleteOpen, setDeleteOpen] = useState(false);

  const query = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProjectCard(projectId),
  });

  const deleteMut = useMutation({
    mutationFn: () => deleteProject(projectId),
    onSuccess: () => {
      toast.success('Проект удалён');
      qc.invalidateQueries({ queryKey: projectKeys.all });
      navigate({ to: '/projects' });
    },
    onError: () => toast.error('Не удалось удалить проект'),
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
        <EmptyState icon={SearchX} title="Проект не найден" />
        <Button variant="outline" asChild>
          <Link to="/projects">К списку проектов</Link>
        </Button>
      </div>
    );
  }

  const project = query.data;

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
            <BreadcrumbLink asChild>
              <Link to="/clients/$clientId" params={{ clientId: project.clientId }}>
                {project.clientName}
              </Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{project.name}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <PageHeader
        title={project.name}
        description={project.description ?? undefined}
        actions={
          <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
            <Trash2 className="size-4" /> Удалить
          </Button>
        }
      />

      <Tabs defaultValue="info">
        <TabsList className="grid grid-cols-3 w-full max-w-xl">
          <TabsTrigger value="info">Информация</TabsTrigger>
          <TabsTrigger value="team">Команда</TabsTrigger>
          <TabsTrigger value="reimbursements">Возмещения</TabsTrigger>
        </TabsList>

        <TabsContent value="info">
          <ProjectInfoTab project={project} />
        </TabsContent>

        <TabsContent value="team">
          <ProjectTeamTab project={project} />
        </TabsContent>

        <TabsContent value="reimbursements">
          <ProjectReimbursementsTab projectId={project.id} />
        </TabsContent>
      </Tabs>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить проект «{project.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Он скроется из активных списков, но останется в истории.
            </AlertDialogDescription>
          </AlertDialogHeader>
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

/* ---- «Информация» tab (payroll-ymx owns) -------------------------------- */
function ProjectInfoTab({ project }: { project: ProjectCard }) {
  const qc = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? '');

  const editMut = useMutation({
    mutationFn: (body: UpdateProjectBody) => updateProject(project.id, body),
    onSuccess: () => {
      toast.success('Проект сохранён');
      qc.invalidateQueries({ queryKey: projectKeys.detail(project.id) });
      qc.invalidateQueries({ queryKey: projectKeys.all });
      setEditOpen(false);
    },
    onError: () => toast.error('Не удалось сохранить'),
  });

  useEffect(() => {
    if (editOpen) {
      setName(project.name);
      setDescription(project.description ?? '');
    }
  }, [editOpen, project]);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
          <Pencil className="size-4" /> Редактировать
        </Button>
      </div>
      <Card>
        <CardContent className="pt-6 space-y-4">
          <dl className="grid grid-cols-[160px_1fr] gap-y-2 text-sm">
            <dt className="text-muted-foreground">Название</dt>
            <dd>{project.name}</dd>
            <dt className="text-muted-foreground">Заказчик</dt>
            <dd>
              <Link
                to="/clients/$clientId"
                params={{ clientId: project.clientId }}
                className="hover:underline"
              >
                {project.clientName}
              </Link>
            </dd>
            <dt className="text-muted-foreground">Описание</dt>
            <dd>{project.description ?? '—'}</dd>
          </dl>
          <div>
            <p className="mb-2 text-sm text-muted-foreground">Подпроекты</p>
            {project.subprojects.length === 0 ? (
              <span className="text-sm text-muted-foreground">Подпроекты не заданы</span>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {project.subprojects.map((s) => (
                  <Badge key={s} variant="secondary">
                    {s}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Редактировать проект</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              editMut.mutate({ name: name.trim(), description: description.trim() || undefined });
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="p-name">Название</Label>
              <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="p-desc">Описание</Label>
              <Input
                id="p-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                Отмена
              </Button>
              <Button type="submit" disabled={!name.trim() || editMut.isPending}>
                {editMut.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Сохранить
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---- «Команда» tab (payroll-dfn fills this) ----------------------------- */
function ProjectTeamTab({ project }: { project: ProjectCard }) {
  const [addOpen, setAddOpen] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Команда проекта</h3>
        <Button size="sm" onClick={() => setAddOpen(true)}>
          <UserPlus className="size-4" /> Добавить участника
        </Button>
      </div>

      {project.members.length === 0 ? (
        <EmptyState
          icon={UserPlus}
          title="В проекте нет участников"
          description="Добавьте первого участника команды."
          action={
            <Button onClick={() => setAddOpen(true)}>
              <UserPlus className="size-4" /> Добавить участника
            </Button>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Участник</TableHead>
                <TableHead>Роль</TableHead>
                <TableHead>Статус</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {project.members.map((m: MemberShell) => (
                <TableRow key={m.id} className={m.active ? '' : 'text-muted-foreground'}>
                  <TableCell className="font-medium">
                    <Link
                      to="/projects/$projectId/team/$memberId"
                      params={{ projectId: project.id, memberId: m.id }}
                      className="hover:underline"
                    >
                      {m.devName}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {m.clientRoleName ? (
                      <Badge variant="secondary">{m.clientRoleName}</Badge>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {m.active ? <Badge>Активен</Badge> : <Badge variant="outline">Завершён</Badge>}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-8">
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem asChild>
                          <Link
                            to="/projects/$projectId/team/$memberId"
                            params={{ projectId: project.id, memberId: m.id }}
                          >
                            Открыть
                          </Link>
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

      <AddMemberDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        projectId={project.id}
        clientId={project.clientId}
        defaultCurrency="USD"
      />
    </div>
  );
}

function AddMemberDialog({
  open,
  onOpenChange,
  projectId,
  clientId,
  defaultCurrency,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
  clientId: string;
  defaultCurrency: string;
}) {
  const qc = useQueryClient();
  const { data: session } = useSession();
  const developersQuery = useDevelopers({});
  const rolesQuery = useQuery({
    queryKey: ['clients', clientId, 'roles'],
    queryFn: () => listClientRoles(clientId),
    enabled: open,
  });

  const [devId, setDevId] = useState('');
  const [roleId, setRoleId] = useState<string>('');
  const [startDate, setStartDate] = useState('');
  const [rate, setRate] = useState('');
  const [rateType, setRateType] = useState<AddMemberBody['rate_type']>('monthly');
  const [currency, setCurrency] = useState(defaultCurrency);

  useEffect(() => {
    if (open) {
      setDevId('');
      setRoleId('');
      setStartDate('');
      setRate('');
      setRateType('monthly');
      setCurrency(defaultCurrency);
    }
  }, [open, defaultCurrency]);

  const addMut = useMutation({
    mutationFn: (body: AddMemberBody) => addMember(projectId, body),
    onSuccess: () => {
      toast.success('Участник добавлен');
      qc.invalidateQueries({ queryKey: memberKeys.list(projectId) });
      qc.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
      onOpenChange(false);
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : 'Не удалось добавить участника'),
  });

  const curatorId = session?.user.id ?? '';
  const valid =
    devId &&
    startDate &&
    /^\d+(\.\d{1,4})?$/.test(rate) &&
    /^[A-Za-z]{3}$/.test(currency) &&
    curatorId;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Новый участник</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            addMut.mutate({
              dev_id: devId,
              client_role_id: roleId || undefined,
              curator_user_id: curatorId,
              start_date: startDate,
              rate,
              rate_type: rateType,
              rate_currency: currency.toUpperCase(),
            });
          }}
        >
          <div className="space-y-2">
            <Label>Разработчик</Label>
            <Select value={devId} onValueChange={setDevId}>
              <SelectTrigger>
                <SelectValue placeholder="Выберите разработчика" />
              </SelectTrigger>
              <SelectContent>
                {(developersQuery.data?.developers ?? []).map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Роль заказчика</Label>
            <Select value={roleId} onValueChange={setRoleId}>
              <SelectTrigger>
                <SelectValue placeholder="Без роли" />
              </SelectTrigger>
              <SelectContent>
                {(rolesQuery.data?.roles ?? []).map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.roleName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Дата начала</Label>
            <DateField value={startDate || undefined} onChange={setStartDate} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-2">
              <Label htmlFor="m-rate">Ставка</Label>
              <Input
                id="m-rate"
                inputMode="decimal"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Тип</Label>
              <Select
                value={rateType}
                onValueChange={(v) => setRateType(v as AddMemberBody['rate_type'])}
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
            <div className="space-y-2">
              <Label htmlFor="m-cur">Валюта</Label>
              <Input
                id="m-cur"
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
            <Button type="submit" disabled={!valid || addMut.isPending}>
              {addMut.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Добавить
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
