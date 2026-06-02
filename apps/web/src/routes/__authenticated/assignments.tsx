import { createFileRoute } from '@tanstack/react-router';
import { ClipboardList, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  AssignmentCreateDialog,
  isDuplicateError,
} from '@/components/assignments/assignment-create-dialog';
import { AssignmentRateCell } from '@/components/assignments/assignment-rate-cell';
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
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  type Assignment,
  SYNCED_ROLE_SENTINEL,
  useAssignments,
  useCreateAssignment,
  useDeleteAssignment,
  useUpdateRate,
} from '@/lib/api/assignments';

export const Route = createFileRoute('/__authenticated/assignments')({
  component: AssignmentsPage,
});

const SKELETON_ROWS = ['s1', 's2', 's3', 's4', 's5', 's6'];
const COLUMNS = ['dev', 'project', 'role', 'kind', 'rate', 'currency', 'payer', 'actions'] as const;
const COLS = COLUMNS.length;

function RateTypeBadge({ rateType }: { rateType: string }) {
  return <Badge variant="secondary">{rateType === 'hourly' ? 'Почасовая' : 'Месячная'}</Badge>;
}

function AssignmentsPage() {
  const query = useAssignments();
  const createMutation = useCreateAssignment();
  const updateRate = useUpdateRate();
  const deleteMutation = useDeleteAssignment();

  const [addOpen, setAddOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Assignment | null>(null);

  const rows = query.data?.assignments ?? [];

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Назначения</h1>
          <p className="text-muted-foreground">
            Разработчик · Проект · Роль — ставки и плательщики
          </p>
        </div>
        <Button onClick={() => setAddOpen(true)}>
          <Plus className="h-4 w-4 mr-2" /> Добавить назначение
        </Button>
      </div>

      {query.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between">
            Не удалось загрузить назначения.
            <Button variant="outline" size="sm" onClick={() => query.refetch()}>
              Повторить
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <TooltipProvider>
          <div className="rounded-md border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Разработчик</TableHead>
                  <TableHead>Проект</TableHead>
                  <TableHead>Роль</TableHead>
                  <TableHead>Вид</TableHead>
                  <TableHead className="text-right">Ставка</TableHead>
                  <TableHead>Валюта</TableHead>
                  <TableHead>Плательщик</TableHead>
                  <TableHead className="text-right">Действия</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.isLoading ? (
                  SKELETON_ROWS.map((k) => (
                    <TableRow key={k}>
                      {COLUMNS.map((col) => (
                        <TableCell key={`${k}-${col}`}>
                          <Skeleton className="h-4 w-20" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={COLS}>
                      <div className="flex flex-col items-center gap-2 py-10 text-muted-foreground">
                        <ClipboardList className="h-8 w-8" />
                        <span>Назначений пока нет</span>
                        <span className="text-sm">
                          Назначения создаются автоматически при синхронизации или добавьте вручную
                        </span>
                        <Button variant="ghost" size="sm" onClick={() => setAddOpen(true)}>
                          <Plus className="h-4 w-4 mr-2" /> Добавить назначение
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((a) => {
                    const synced = a.role === SYNCED_ROLE_SENTINEL;
                    const busy = updateRate.isPending && updateRate.variables?.id === a.id;
                    return (
                      <TableRow key={a.id} aria-busy={busy} className="group">
                        <TableCell className="font-mono text-xs">{a.devId}</TableCell>
                        <TableCell className="font-mono text-xs">{a.projectId}</TableCell>
                        <TableCell>
                          {synced ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Badge variant="outline">Синхронизировано</Badge>
                              </TooltipTrigger>
                              <TooltipContent>
                                Роль не задана клиентом — выбрана при синхронизации
                              </TooltipContent>
                            </Tooltip>
                          ) : (
                            a.role
                          )}
                        </TableCell>
                        <TableCell>
                          <RateTypeBadge rateType={a.rateType} />
                        </TableCell>
                        <TableCell className="text-right">
                          <AssignmentRateCell
                            rate={a.rate}
                            currency={a.rateCurrency}
                            pending={busy}
                            onCommit={(rate) =>
                              updateRate.mutate({
                                id: a.id,
                                body: { rate, rate_currency: a.rateCurrency },
                              })
                            }
                          />
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground uppercase">
                          {a.rateCurrency}
                        </TableCell>
                        <TableCell>
                          {a.contractorId ? (
                            <span className="font-mono text-xs">{a.contractorId}</span>
                          ) : (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="text-muted-foreground">—</span>
                              </TooltipTrigger>
                              <TooltipContent>Плательщик не выбран — задаёт ФД</TooltipContent>
                            </Tooltip>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Удалить назначение"
                            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                            onClick={() => setDeleteTarget(a)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </TooltipProvider>
      )}

      <AssignmentCreateDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        pending={createMutation.isPending}
        onSubmit={(body, onDuplicate) =>
          createMutation.mutate(body, {
            onSuccess: () => setAddOpen(false),
            onError: (err) => {
              if (isDuplicateError(err)) onDuplicate();
            },
          })
        }
      />

      <AlertDialog open={deleteTarget != null} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить назначение?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget
                ? `${deleteTarget.role} · слот освободится — назначение можно создать заново`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (!deleteTarget) return;
                deleteMutation.mutate(deleteTarget.id, {
                  onSuccess: () => setDeleteTarget(null),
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
