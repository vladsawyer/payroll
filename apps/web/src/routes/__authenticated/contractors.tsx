import type { ContractorCreate, Jurisdiction } from '@payrollinc/shared';
import { createFileRoute } from '@tanstack/react-router';
import { Building2, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ContractorDialog } from '@/components/contractors/contractor-dialog';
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { ApiError } from '@/lib/api';
import {
  type Contractor,
  useContractors,
  useCreateContractor,
  useDeleteContractor,
  useUpdateContractor,
} from '@/lib/api/contractors';

export const Route = createFileRoute('/__authenticated/contractors')({
  component: ContractorsPage,
});

const SKELETON_ROWS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];

function ContractorsPage() {
  const [search, setSearch] = useState('');
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction | ''>('');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const q = useDebouncedValue(search, 300);

  const contractorsQuery = useContractors({
    q: q || undefined,
    jurisdiction: jurisdiction || undefined,
    includeDeleted,
  });
  const createMutation = useCreateContractor();
  const updateMutation = useUpdateContractor();
  const deleteMutation = useDeleteContractor();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Contractor | null>(null);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Contractor | null>(null);
  const [deleteError, setDeleteError] = useState('');

  const rows = contractorsQuery.data?.contractors ?? [];

  function openCreate() {
    setEditing(null);
    setFormError('');
    setDialogOpen(true);
  }
  function openEdit(c: Contractor) {
    setEditing(c);
    setFormError('');
    setDialogOpen(true);
  }

  function submit(payload: ContractorCreate) {
    setFormError('');
    const onError = (err: unknown) => {
      setFormError(err instanceof ApiError ? err.message : 'Не удалось сохранить плательщика');
    };
    if (editing) {
      updateMutation.mutate(
        { id: editing.id, data: payload },
        { onSuccess: () => setDialogOpen(false), onError }
      );
    } else {
      createMutation.mutate(payload, { onSuccess: () => setDialogOpen(false), onError });
    }
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Плательщики</h1>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4 mr-2" /> Добавить плательщика
        </Button>
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Поиск по названию"
            className="pl-8"
            placeholder="Поиск по названию…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <ToggleGroup
          type="single"
          value={jurisdiction || 'ALL'}
          onValueChange={(v) => setJurisdiction(v === 'ALL' || !v ? '' : (v as Jurisdiction))}
        >
          <ToggleGroupItem value="ALL">Все</ToggleGroupItem>
          <ToggleGroupItem value="RU">РФ</ToggleGroupItem>
          <ToggleGroupItem value="US">США</ToggleGroupItem>
        </ToggleGroup>
        <Label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={includeDeleted}
            onCheckedChange={(v) => setIncludeDeleted(v === true)}
          />
          Показать отключённых
        </Label>
      </div>

      {contractorsQuery.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between">
            Не удалось загрузить список.
            <Button variant="outline" size="sm" onClick={() => contractorsQuery.refetch()}>
              Повторить
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Название</TableHead>
                <TableHead>Юрисдикция</TableHead>
                <TableHead>Форма</TableHead>
                <TableHead>Контакт</TableHead>
                <TableHead className="text-right">Действия</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {contractorsQuery.isLoading ? (
                SKELETON_ROWS.map((k) => (
                  <TableRow key={k}>
                    {['n', 'j', 'f', 'c', 'a'].map((col) => (
                      <TableCell key={`${k}-${col}`}>
                        <Skeleton className="h-5 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5}>
                    <div className="flex flex-col items-center gap-2 py-10 text-muted-foreground">
                      <Building2 className="h-8 w-8" />
                      {q ? (
                        <>
                          <span>Ничего не найдено по запросу «{q}»</span>
                          <Button variant="ghost" size="sm" onClick={() => setSearch('')}>
                            Сбросить поиск
                          </Button>
                        </>
                      ) : (
                        <span>Пока нет плательщиков</span>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((c) => {
                  const deleted = c.deletedAt != null;
                  const orgForm = c.jurisdiction === 'RU' ? c.orgForm : c.usOrgForm;
                  const contact =
                    c.jurisdiction === 'RU'
                      ? c.ruEmail || c.ruPhone
                      : c.usFullName || c.usBeneficiary;
                  return (
                    <TableRow key={c.id} className={deleted ? 'text-muted-foreground' : undefined}>
                      <TableCell>{c.displayName}</TableCell>
                      <TableCell>
                        <Badge variant={c.jurisdiction === 'RU' ? 'secondary' : 'outline'}>
                          {c.jurisdiction === 'RU' ? 'РФ' : 'США'}
                        </Badge>
                      </TableCell>
                      <TableCell>{orgForm ?? '—'}</TableCell>
                      <TableCell className="text-muted-foreground">{contact ?? '—'}</TableCell>
                      <TableCell className="text-right">
                        {!deleted && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon">
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => openEdit(c)}>
                                <Pencil className="h-4 w-4 mr-2" /> Редактировать
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => {
                                  setDeleteError('');
                                  setDeleteTarget(c);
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

      <ContractorDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        contractor={editing}
        pending={createMutation.isPending || updateMutation.isPending}
        serverError={formError}
        onSubmit={submit}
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
            <AlertDialogTitle>Удалить плательщика «{deleteTarget?.displayName}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Плательщик будет помечен как отключённый.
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
                      err instanceof ApiError ? err.message : 'Не удалось удалить плательщика'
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
