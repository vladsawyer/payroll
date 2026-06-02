import type { PerformerContractCreate } from '@payrollinc/shared';
import { FileText, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ContractDialog } from '@/components/performers/contract-dialog';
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ApiError } from '@/lib/api';
import {
  type PerformerContract,
  useContractsForPerformer,
  useCreateContract,
  useDeleteContract,
  useUpdateContract,
} from '@/lib/api/performer-contracts';

export function ContractsTab({ performerId }: { performerId: string }) {
  const contractsQuery = useContractsForPerformer(performerId);
  const createMutation = useCreateContract(performerId);
  const updateMutation = useUpdateContract(performerId);
  const deleteMutation = useDeleteContract(performerId);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PerformerContract | null>(null);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PerformerContract | null>(null);

  const rows = contractsQuery.data?.contracts ?? [];

  function submit(payload: PerformerContractCreate) {
    setFormError('');
    const onError = (err: unknown) =>
      setFormError(err instanceof ApiError ? err.message : 'Не удалось сохранить договор');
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
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Договоры</h2>
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setFormError('');
            setDialogOpen(true);
          }}
        >
          <Plus className="h-4 w-4 mr-2" /> Добавить договор
        </Button>
      </div>

      {contractsQuery.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between">
            Не удалось загрузить договоры.
            <Button variant="outline" size="sm" onClick={() => contractsQuery.refetch()}>
              Повторить
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Плательщик</TableHead>
                <TableHead>Юрисдикция</TableHead>
                <TableHead>Договор есть</TableHead>
                <TableHead>Шаблон</TableHead>
                <TableHead>Дата</TableHead>
                <TableHead className="text-right">Действия</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {contractsQuery.isLoading ? (
                ['c1', 'c2', 'c3'].map((k) => (
                  <TableRow key={k}>
                    {['a', 'b', 'c', 'd', 'e', 'f'].map((col) => (
                      <TableCell key={`${k}-${col}`}>
                        <Skeleton className="h-5 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6}>
                    <div className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
                      <FileText className="h-8 w-8" />
                      <span>Для этого исполнителя ещё нет договоров</span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>{c.displayName}</TableCell>
                    <TableCell>
                      <Badge variant={c.jurisdiction === 'RU' ? 'secondary' : 'outline'}>
                        {c.jurisdiction === 'RU' ? 'РФ' : 'США'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={c.contractExists ? 'default' : 'outline'}>
                        {c.contractExists ? 'Есть' : 'Нет'}
                      </Badge>
                    </TableCell>
                    <TableCell>{c.template ?? '—'}</TableCell>
                    <TableCell>
                      {c.contractDate ? new Date(c.contractDate).toLocaleDateString('ru-RU') : '—'}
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
                            onClick={() => {
                              setEditing(c);
                              setFormError('');
                              setDialogOpen(true);
                            }}
                          >
                            <Pencil className="h-4 w-4 mr-2" /> Редактировать
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={() => setDeleteTarget(c)}
                          >
                            <Trash2 className="h-4 w-4 mr-2" /> Удалить
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      <ContractDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        contract={editing}
        pending={createMutation.isPending || updateMutation.isPending}
        serverError={formError}
        onSubmit={submit}
      />

      <AlertDialog open={deleteTarget != null} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить договор? Действие необратимо.</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              Удаление может привести к тому, что сплит позже не пройдёт проверку.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
                setDeleteTarget(null);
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
