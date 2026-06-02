import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { MoreHorizontal, Pencil, Plus, Search, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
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
import { Badge } from '@/components/ui/badge';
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
import { type Performer, useDeletePerformer, usePerformers } from '@/lib/api/performers';

export const Route = createFileRoute('/__authenticated/performers/')({
  component: PerformersPage,
});

const SKELETON_ROWS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];

function PerformersPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const q = useDebouncedValue(search, 300);

  const performersQuery = usePerformers({ q: q || undefined, includeDeleted });
  const deleteMutation = useDeletePerformer();

  const [deleteTarget, setDeleteTarget] = useState<Performer | null>(null);
  const [deleteError, setDeleteError] = useState('');

  const rows = performersQuery.data?.performers ?? [];

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Исполнители</h1>
        <Button asChild>
          <Link to="/performers/$id" params={{ id: 'new' }}>
            <Plus className="h-4 w-4 mr-2" /> Добавить исполнителя
          </Link>
        </Button>
      </div>

      <div className="flex items-center gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Поиск по ФИО"
            className="pl-8"
            placeholder="Поиск по ФИО…"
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

      {performersQuery.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between">
            Не удалось загрузить список.
            <Button variant="outline" size="sm" onClick={() => performersQuery.refetch()}>
              Повторить
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ФИО</TableHead>
                <TableHead>Раб. e-mail</TableHead>
                <TableHead>ЭДО</TableHead>
                <TableHead className="text-right">Действия</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {performersQuery.isLoading ? (
                SKELETON_ROWS.map((k) => (
                  <TableRow key={k}>
                    {['a', 'b', 'c', 'd'].map((col) => (
                      <TableCell key={`${k}-${col}`}>
                        <Skeleton className="h-5 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4}>
                    <div className="flex flex-col items-center gap-2 py-10 text-muted-foreground">
                      <Users className="h-8 w-8" />
                      {q ? (
                        <>
                          <span>Ничего не найдено по запросу «{q}»</span>
                          <Button variant="ghost" size="sm" onClick={() => setSearch('')}>
                            Сбросить поиск
                          </Button>
                        </>
                      ) : (
                        <span>Пока нет исполнителей</span>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((p) => {
                  const deleted = p.deletedAt != null;
                  const name = (p.fullName || p.usFullName || '—') + (deleted ? ' [Отключён]' : '');
                  return (
                    <TableRow key={p.id} className={deleted ? 'text-muted-foreground' : undefined}>
                      <TableCell>
                        <Link
                          to="/performers/$id"
                          params={{ id: p.id }}
                          className="hover:underline"
                        >
                          {name}
                        </Link>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{p.workEmail ?? '—'}</TableCell>
                      <TableCell>
                        <Badge variant={p.edoEnabled ? 'secondary' : 'outline'}>
                          {p.edoEnabled ? 'Вкл' : 'Выкл'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon">
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={() =>
                                navigate({ to: '/performers/$id', params: { id: p.id } })
                              }
                            >
                              <Pencil className="h-4 w-4 mr-2" /> Открыть
                            </DropdownMenuItem>
                            {!deleted && (
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => {
                                  setDeleteError('');
                                  setDeleteTarget(p);
                                }}
                              >
                                <Trash2 className="h-4 w-4 mr-2" /> Удалить
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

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
            <AlertDialogTitle>Удалить исполнителя?</AlertDialogTitle>
            <AlertDialogDescription>
              Исполнитель будет помечен как отключённый.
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
                  onError: (err) =>
                    setDeleteError(
                      err instanceof ApiError ? err.message : 'Не удалось удалить исполнителя'
                    ),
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
