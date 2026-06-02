import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { FolderKanban, Loader2, MoreHorizontal, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { DataTableSkeleton } from '@/components/data-table-skeleton';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api';
import { type Client, clientKeys, listClients } from '@/lib/api/clients';
import {
  type CreateProjectBody,
  createProject,
  listProjects,
  type Project,
  projectKeys,
} from '@/lib/api/projects';

export const Route = createFileRoute('/__authenticated/projects/')({
  component: ProjectsPage,
  validateSearch: (search: Record<string, unknown>) => ({
    clientId: typeof search.clientId === 'string' ? search.clientId : undefined,
  }),
});

function ProjectsPage() {
  const { clientId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);

  const clientsQuery = useQuery({ queryKey: clientKeys.list(), queryFn: listClients });
  const projectsQuery = useQuery({
    queryKey: projectKeys.list(clientId),
    queryFn: () => listProjects(clientId),
  });

  // Open the create dialog automatically when navigated here with a client scope.
  useEffect(() => {
    if (clientId) setCreateOpen(true);
  }, [clientId]);

  const createMut = useMutation({
    mutationFn: (body: CreateProjectBody) => createProject(body),
    onSuccess: () => {
      toast.success('Проект сохранён');
      qc.invalidateQueries({ queryKey: projectKeys.all });
      setCreateOpen(false);
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : 'Не удалось сохранить проект'),
  });

  const clients = clientsQuery.data?.clients ?? [];
  const projects = projectsQuery.data?.projects ?? [];
  const clientNameById = new Map(clients.map((c: Client) => [c.id, c.name]));

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <PageHeader
        title="Проекты"
        description="Видны всем кураторам"
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" /> Добавить проект
          </Button>
        }
      />

      <div className="flex items-center gap-2">
        <Select
          value={clientId ?? 'all'}
          onValueChange={(v) => navigate({ search: { clientId: v === 'all' ? undefined : v } })}
        >
          <SelectTrigger className="w-64">
            <SelectValue placeholder="Все заказчики" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Все заказчики</SelectItem>
            {clients.map((c: Client) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {clientId ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate({ search: { clientId: undefined } })}
          >
            <X className="size-4" /> Сбросить
          </Button>
        ) : null}
      </div>

      {projectsQuery.isLoading ? (
        <DataTableSkeleton />
      ) : projectsQuery.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between">
            Не удалось загрузить проекты.
            <Button variant="outline" size="sm" onClick={() => projectsQuery.refetch()}>
              Повторить
            </Button>
          </AlertDescription>
        </Alert>
      ) : projects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title={clientId ? 'У этого заказчика нет проектов' : 'Пока нет проектов'}
          action={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> Добавить проект
            </Button>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Название</TableHead>
                <TableHead>Заказчик</TableHead>
                <TableHead>Подпроекты</TableHead>
                <TableHead>Описание</TableHead>
                <TableHead className="w-10" />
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
                  <TableCell className="text-muted-foreground">
                    <Link
                      to="/clients/$clientId"
                      params={{ clientId: p.clientId }}
                      className="hover:underline"
                    >
                      {clientNameById.get(p.clientId) ?? 'Заказчик'}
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
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-8">
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem asChild>
                          <Link to="/projects/$projectId" params={{ projectId: p.id }}>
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

      <ProjectFormDialog
        open={createOpen}
        onOpenChange={(v) => {
          setCreateOpen(v);
          if (!v && clientId) navigate({ search: { clientId: undefined } });
        }}
        clients={clients}
        lockedClientId={clientId}
        pending={createMut.isPending}
        onSubmit={(body) => createMut.mutate(body)}
      />
    </div>
  );
}

export function ProjectFormDialog({
  open,
  onOpenChange,
  clients,
  lockedClientId,
  initial,
  pending,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  clients: Client[];
  lockedClientId?: string;
  initial?: Project;
  pending: boolean;
  onSubmit: (body: CreateProjectBody) => void;
}) {
  const [clientIdValue, setClientIdValue] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [subprojects, setSubprojects] = useState<string[]>([]);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (open) {
      setClientIdValue(initial?.clientId ?? lockedClientId ?? '');
      setName(initial?.name ?? '');
      setDescription(initial?.description ?? '');
      setSubprojects(initial?.subprojects ?? []);
      setDraft('');
    }
  }, [open, initial, lockedClientId]);

  const addChip = () => {
    const t = draft.trim();
    if (t && !subprojects.includes(t)) setSubprojects([...subprojects, t]);
    setDraft('');
  };

  const valid = clientIdValue && name.trim();
  const clientLocked = Boolean(lockedClientId) || Boolean(initial);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{initial ? 'Редактировать проект' : 'Новый проект'}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            onSubmit({
              client_id: clientIdValue,
              name: name.trim(),
              description: description.trim() || undefined,
              subprojects,
            });
          }}
        >
          <div className="space-y-2">
            <Label>Заказчик</Label>
            <Select value={clientIdValue} onValueChange={setClientIdValue} disabled={clientLocked}>
              <SelectTrigger>
                <SelectValue placeholder="Выберите заказчика" />
              </SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="project-name">Название</Label>
            <Input id="project-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="project-description">Описание</Label>
            <Textarea
              id="project-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>Подпроекты</Label>
            <div className="flex flex-wrap gap-1.5 rounded-md border border-input bg-transparent px-3 py-2 min-h-9 focus-within:ring-1 focus-within:ring-ring">
              {subprojects.map((s) => (
                <Badge key={s} variant="secondary" className="gap-1">
                  {s}
                  <button
                    type="button"
                    onClick={() => setSubprojects(subprojects.filter((x) => x !== s))}
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
              <input
                className="flex-1 bg-transparent text-sm outline-none"
                value={draft}
                placeholder="Backend, Frontend…"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    addChip();
                  } else if (e.key === 'Backspace' && !draft && subprojects.length) {
                    setSubprojects(subprojects.slice(0, -1));
                  }
                }}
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
