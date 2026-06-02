import type { ChargeTarget, ReimbursementStatus } from '@payrollinc/shared';
import { createFileRoute } from '@tanstack/react-router';
import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  MoreHorizontal,
  Pencil,
  Plus,
  Receipt,
  Send,
  SendHorizontal,
  Trash2,
  Undo2,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { ChargeTargetSelect } from '@/components/reimbursements/charge-target-select';
import { categoryLabel } from '@/components/reimbursements/reimbursement-categories';
import {
  ReimbursementForm,
  type ReimbursementFormValues,
} from '@/components/reimbursements/reimbursement-form';
import {
  ReimbursementStatusBadge,
  STATUS_LABELS,
  STATUS_ORDER,
} from '@/components/reimbursements/reimbursement-status-badge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Textarea } from '@/components/ui/textarea';
import {
  type Reimbursement,
  useApproveReimbursement,
  useCreateReimbursement,
  useDeleteReimbursement,
  usePayReimbursement,
  useReimbursements,
  useRejectReimbursement,
  useReturnReimbursement,
  useSendReimbursement,
  useUpdateReimbursement,
} from '@/lib/api/reimbursements';
import { useSession } from '@/lib/auth-client';
import { formatDate, formatRate } from '@/lib/format';

/**
 * Reimbursements list page (F-24/F-25). Role-aware: curator sees own (scoped
 * server-side) with create/edit/delete/send actions on own rows; FD sees ALL
 * (with a «Куратор» column) and approve/reject/return/pay + charge_target
 * actions. All mutating actions mirror REIMB_TRANSITIONS / the service guards so
 * the UI never offers an action the API will reject.
 */

export const Route = createFileRoute('/__authenticated/reimbursements')({
  component: ReimbursementsPage,
});

const ALL = 'all';

function ReimbursementsPage() {
  const { data: session } = useSession();
  const role = session?.user?.role;
  const isFd = role === 'fd';
  const isCurator = role === 'curator';

  const [statusFilter, setStatusFilter] = useState<string>(ALL);
  const { data, isLoading, isError, refetch } = useReimbursements({
    status: statusFilter === ALL ? undefined : statusFilter,
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Reimbursement | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Reimbursement | null>(null);
  const [approveTarget, setApproveTarget] = useState<Reimbursement | null>(null);
  const [returnTarget, setReturnTarget] = useState<Reimbursement | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Reimbursement | null>(null);
  const [payTarget, setPayTarget] = useState<Reimbursement | null>(null);

  const create = useCreateReimbursement();
  const update = useUpdateReimbursement();
  const del = useDeleteReimbursement();
  const send = useSendReimbursement();
  const approve = useApproveReimbursement();
  const reject = useRejectReimbursement();
  const ret = useReturnReimbursement();
  const pay = usePayReimbursement();

  const rows = data?.reimbursements ?? [];

  function handleCreate(values: ReimbursementFormValues) {
    create.mutate(values, { onSuccess: () => setCreateOpen(false) });
  }
  function handleEdit(values: ReimbursementFormValues) {
    if (!editTarget) return;
    update.mutate({ id: editTarget.id, patch: values }, { onSuccess: () => setEditTarget(null) });
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Возмещения</h1>
          <p className="text-muted-foreground text-sm">
            {isFd ? 'Заявки на возмещение по всем кураторам' : 'Ваши заявки на возмещение расходов'}
          </p>
        </div>
        {isCurator ? (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" /> Создать возмещение
          </Button>
        ) : null}
      </div>

      <div className="flex gap-2">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Все статусы" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Все статусы</SelectItem>
            {STATUS_ORDER.map((s) => (
              <SelectItem key={s} value={s}>
                {STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isError ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertTitle>Не удалось загрузить возмещения</AlertTitle>
          <AlertDescription>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              Повторить
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                {isFd ? <TableHead>Куратор</TableHead> : null}
                <TableHead>Категория</TableHead>
                <TableHead className="text-right">Сумма</TableHead>
                <TableHead>Желаемая дата</TableHead>
                {isFd ? <TableHead>Источник списания</TableHead> : null}
                <TableHead>Статус</TableHead>
                <TableHead className="text-right">Действия</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                ['s1', 's2', 's3', 's4'].map((k) => (
                  <TableRow key={k}>
                    <TableCell colSpan={isFd ? 7 : 5}>
                      <Skeleton className="h-6 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={isFd ? 7 : 5}>
                    <div className="flex flex-col items-center gap-2 py-10 text-center">
                      <Receipt className="size-10 text-muted-foreground" />
                      <p className="font-medium">Возмещений пока нет</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((r) => (
                  <TableRow key={r.id}>
                    {isFd ? (
                      <TableCell className="text-muted-foreground">{r.curatorUserId}</TableCell>
                    ) : null}
                    <TableCell>{categoryLabel(r.category, r.otherText)}</TableCell>
                    <TableCell className="text-right">{formatRate(r.amount, r.currency)}</TableCell>
                    <TableCell>{formatDate(r.desiredPayDate)}</TableCell>
                    {isFd ? (
                      <TableCell>
                        <ChargeTargetSelect value={r.chargeTarget} readOnly />
                      </TableCell>
                    ) : null}
                    <TableCell>
                      <ReimbursementStatusBadge status={r.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      <RowActions
                        row={r}
                        isFd={isFd}
                        isCurator={isCurator}
                        onSend={() => send.mutate({ id: r.id, version: r.version })}
                        onEdit={() => setEditTarget(r)}
                        onDelete={() => setDeleteTarget(r)}
                        onApprove={() => setApproveTarget(r)}
                        onReturn={() => setReturnTarget(r)}
                        onReject={() => setRejectTarget(r)}
                        onPay={() => setPayTarget(r)}
                      />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Создать возмещение</DialogTitle>
            <DialogDescription>Заявка на возмещение расходов.</DialogDescription>
          </DialogHeader>
          <ReimbursementForm
            mode="create"
            isSubmitting={create.isPending}
            onSubmit={handleCreate}
            onCancel={() => setCreateOpen(false)}
          />
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={editTarget !== null} onOpenChange={(o) => !o && setEditTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Редактировать возмещение</DialogTitle>
            {editTarget?.status === 'returned' && editTarget.returnComment ? (
              <DialogDescription className="text-amber-600 dark:text-amber-400">
                Комментарий ФД: {editTarget.returnComment}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          {editTarget ? (
            <ReimbursementForm
              mode="edit"
              isSubmitting={update.isPending}
              defaultValues={{
                dev_id: editTarget.devId ?? '',
                project_id: editTarget.projectId ?? '',
                category: editTarget.category,
                amount: editTarget.amount,
                currency: editTarget.currency,
                description: editTarget.description ?? '',
                desired_pay_date: editTarget.desiredPayDate ?? undefined,
                other_text: editTarget.otherText ?? '',
              }}
              onSubmit={handleEdit}
              onCancel={() => setEditTarget(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <AlertDialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить возмещение?</AlertDialogTitle>
            <AlertDialogDescription>Действие необратимо.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleteTarget)
                  del.mutate(deleteTarget.id, { onSuccess: () => setDeleteTarget(null) });
              }}
            >
              Удалить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reject confirm */}
      <AlertDialog open={rejectTarget !== null} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Отклонить возмещение?</AlertDialogTitle>
            <AlertDialogDescription>
              Куратор увидит статус «Отклонён». Источник списания после отклонения изменить нельзя.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (rejectTarget)
                  reject.mutate(
                    { id: rejectTarget.id, version: rejectTarget.version },
                    { onSuccess: () => setRejectTarget(null) }
                  );
              }}
            >
              Отклонить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Pay confirm */}
      <AlertDialog open={payTarget !== null} onOpenChange={(o) => !o && setPayTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Отметить как оплаченное?</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (payTarget)
                  pay.mutate(
                    { id: payTarget.id, version: payTarget.version },
                    { onSuccess: () => setPayTarget(null) }
                  );
              }}
            >
              Оплачено
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Approve dialog (charge_target mandatory) */}
      <ApproveDialog
        target={approveTarget}
        onClose={() => setApproveTarget(null)}
        isSubmitting={approve.isPending}
        onApprove={(chargeTarget) => {
          if (approveTarget)
            approve.mutate(
              {
                id: approveTarget.id,
                input: { charge_target: chargeTarget, version: approveTarget.version },
              },
              { onSuccess: () => setApproveTarget(null) }
            );
        }}
      />

      {/* Return dialog (comment required) */}
      <ReturnDialog
        target={returnTarget}
        onClose={() => setReturnTarget(null)}
        isSubmitting={ret.isPending}
        onReturn={(comment) => {
          if (returnTarget)
            ret.mutate(
              { id: returnTarget.id, returnComment: comment, version: returnTarget.version },
              { onSuccess: () => setReturnTarget(null) }
            );
        }}
      />
    </div>
  );
}

function RowActions({
  row,
  isFd,
  isCurator,
  onSend,
  onEdit,
  onDelete,
  onApprove,
  onReturn,
  onReject,
  onPay,
}: {
  row: Reimbursement;
  isFd: boolean;
  isCurator: boolean;
  onSend: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onApprove: () => void;
  onReturn: () => void;
  onReject: () => void;
  onPay: () => void;
}) {
  const status = row.status as ReimbursementStatus;
  const items: React.ReactNode[] = [];

  if (isCurator) {
    if (status === 'pending') {
      items.push(
        <DropdownMenuItem key="send" onClick={onSend}>
          <Send className="size-4" /> Отправить ФД
        </DropdownMenuItem>,
        <DropdownMenuItem key="edit" onClick={onEdit}>
          <Pencil className="size-4" /> Редактировать
        </DropdownMenuItem>,
        <DropdownMenuItem key="del" variant="destructive" onClick={onDelete}>
          <Trash2 className="size-4" /> Удалить
        </DropdownMenuItem>
      );
    } else if (status === 'returned') {
      items.push(
        <DropdownMenuItem key="resend" onClick={onSend}>
          <SendHorizontal className="size-4" /> Переотправить
        </DropdownMenuItem>,
        <DropdownMenuItem key="edit" onClick={onEdit}>
          <Pencil className="size-4" /> Исправить
        </DropdownMenuItem>
      );
    }
  }

  if (isFd) {
    if (status === 'sent' || status === 'pending') {
      items.push(
        <DropdownMenuItem key="approve" onClick={onApprove}>
          <CheckCircle2 className="size-4" /> Утвердить
        </DropdownMenuItem>,
        <DropdownMenuItem key="reject" variant="destructive" onClick={onReject}>
          <XCircle className="size-4" /> Отклонить
        </DropdownMenuItem>
      );
      if (status === 'sent') {
        items.push(
          <DropdownMenuItem key="return" onClick={onReturn}>
            <Undo2 className="size-4" /> Вернуть на доработку
          </DropdownMenuItem>
        );
      }
    } else if (status === 'approved') {
      items.push(
        <DropdownMenuItem key="pay" onClick={onPay}>
          <BadgeCheck className="size-4" /> Оплачено
        </DropdownMenuItem>
      );
    }
  }

  if (items.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon">
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{items}</DropdownMenuContent>
    </DropdownMenu>
  );
}

function ApproveDialog({
  target,
  onClose,
  isSubmitting,
  onApprove,
}: {
  target: Reimbursement | null;
  onClose: () => void;
  isSubmitting: boolean;
  onApprove: (chargeTarget: ChargeTarget) => void;
}) {
  const [chargeTarget, setChargeTarget] = useState<ChargeTarget | null>(null);
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(o) => {
        if (!o) {
          setChargeTarget(null);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Утвердить возмещение</DialogTitle>
          <DialogDescription>Укажите источник списания.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label>Источник списания *</Label>
          <ChargeTargetSelect value={chargeTarget} onChange={setChargeTarget} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Отмена
          </Button>
          <Button
            disabled={!chargeTarget || isSubmitting}
            onClick={() => chargeTarget && onApprove(chargeTarget)}
          >
            Утвердить
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReturnDialog({
  target,
  onClose,
  isSubmitting,
  onReturn,
}: {
  target: Reimbursement | null;
  onClose: () => void;
  isSubmitting: boolean;
  onReturn: (comment: string) => void;
}) {
  const [comment, setComment] = useState('');
  const trimmed = comment.trim();
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(o) => {
        if (!o) {
          setComment('');
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Вернуть на доработку</DialogTitle>
          <DialogDescription>Куратор получит уведомление и письмо.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="return-comment">Комментарий для куратора *</Label>
          <Textarea
            id="return-comment"
            rows={4}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Опишите, что нужно исправить"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Отмена
          </Button>
          <Button disabled={!trimmed || isSubmitting} onClick={() => onReturn(trimmed)}>
            Вернуть
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
