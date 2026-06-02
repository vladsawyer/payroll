import { createFileRoute } from '@tanstack/react-router';
import { Code2, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { DeveloperDialog } from '@/components/developers/developer-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { ApiError } from '@/lib/api';
import {
  type Developer,
  useCreateDeveloper,
  useDeleteDeveloper,
  useDevelopers,
  useUpdateDeveloper,
} from '@/lib/api/developers';
import { useSession } from '@/lib/auth-client';

export const Route = createFileRoute('/__authenticated/developers')({
  component: DevelopersPage,
});

const SKELETON_ROWS = ['s1', 's2', 's3', 's4', 's5', 's6'];

function DevelopersPage() {
  const { data: session } = useSession();
  const role = session?.user?.role;
  const canWrite = role === 'curator' || role === 'fd' || role === 'docrole';

  const [search, setSearch] = useState('');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const q = useDebouncedValue(search, 300);

  const developersQuery = useDevelopers({ q: q || undefined, includeDeleted });
  const createMutation = useCreateDeveloper();
  const updateMutation = useUpdateDeveloper();
  const deleteMutation = useDeleteDeveloper();

  const [addOpen, setAddOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<Developer | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Developer | null>(null);
  const [deleteError, setDeleteError] = useState('');

  const rows = developersQuery.data?.developers ?? [];

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Разработчики</h1>
        {canWrite && (
          <Button onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4 mr-2" /> Добавить
          </Button>
        )}
      </div>

      <div className="flex items-center gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Поиск по имени"
            className="pl-8"
            placeholder="Поиск по имени…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={includeDeleted}
            onCheckedChange={(v) => setIncludeDeleted(v === true)}
          />
          Показать отключённых
        </Label>
      </div>

      {developersQuery.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between">
            Не удалось загрузить список.
            <Button variant="outline" size="sm" onClick={() => developersQuery.refetch()}>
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
                <TableHead className="text-right">Действия</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {developersQuery.isLoading ? (
                SKELETON_ROWS.map((k) => (
                  <TableRow key={k}>
                    <TableCell>
                      <Skeleton className="h-5 w-48" />
                    </TableCell>
                    <TableCell />
                  </TableRow>
                ))
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={2}>
                    <div className="flex flex-col items-center gap-2 py-10 text-muted-foreground">
                      <Code2 className="h-8 w-8" />
                      {q ? (
                        <>
                          <span>Ничего не найдено по запросу «{q}»</span>
                          <Button variant="ghost" size="sm" onClick={() => setSearch('')}>
                            Сбросить поиск
                          </Button>
                        </>
                      ) : (
                        <span>Пока нет разработчиков</span>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((dev) => {
                  const deleted = dev.deletedAt != null;
                  return (
                    <TableRow
                      key={dev.id}
                      className={deleted ? 'text-muted-foreground' : undefined}
                    >
                      <TableCell>
                        {dev.name}
                        {deleted && ' [Отключён]'}
                      </TableCell>
                      <TableCell className="text-right">
                        {canWrite && !deleted && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon">
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => setRenameTarget(dev)}>
                                <Pencil className="h-4 w-4 mr-2" /> Переименовать
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => {
                                  setDeleteError('');
                                  setDeleteTarget(dev);
                                }}
                              >
                                <Trash2 className="h-4 w-4 mr-2" /> Удалить
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      <DeveloperDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        mode="create"
        pending={createMutation.isPending}
        onSubmit={(name) => createMutation.mutate(name, { onSuccess: () => setAddOpen(false) })}
      />

      <DeveloperDialog
        open={renameTarget != null}
        onOpenChange={(v) => !v && setRenameTarget(null)}
        mode="rename"
        initialName={renameTarget?.name ?? ''}
        pending={updateMutation.isPending}
        onSubmit={(name) => {
          if (renameTarget) {
            updateMutation.mutate(
              { id: renameTarget.id, name },
              { onSuccess: () => setRenameTarget(null) }
            );
          }
        }}
      />

      <AlertDialog
        open={deleteTarget != null}
        onOpenChange={(v) => {
          if (!v) {
            setDeleteTarget(null);
            setDeleteError('');
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить разработчика «{deleteTarget?.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Разработчик будет помечен как отключённый.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && (
            <Alert variant="destructive">
              <AlertDescription>{deleteError}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (!deleteTarget) return;
                deleteMutation.mutate(deleteTarget.id, {
                  onSuccess: () => {
                    setDeleteTarget(null);
                    setDeleteError('');
                  },
                  onError: (err) => {
                    setDeleteError(
                      err instanceof ApiError ? err.message : 'Не удалось удалить разработчика'
                    );
                  },
                });
              }}
            >
              Удалить
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
