import { FileCheck2, Loader2, PenLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { type DocTaskListItem, useFormDocs, useSignEdo } from '@/lib/api/doc-tasks';
import { DocReadyBadge, DocTaskStatusBadge, EdoSignedBadge } from './DocTaskStatusBadge';
import { DocTasksTable } from './DocTasksTable';

/**
 * Audit panel (payroll-icw + payroll-58y): DocRole·FD read-only over ALL curators.
 * DocRole gets the «Сформировать документы» (status pending→done) and «Подписать
 * ЭДО» (status=done & !edo_signed) actions; FD sees the state read-only. The
 * disabled affordances are UX hints — the server (422/409) is the backstop.
 */

export function AuditPanel({ rows, isDocRole }: { rows: DocTaskListItem[]; isDocRole: boolean }) {
  const formDocs = useFormDocs();
  const signEdo = useSignEdo();

  return (
    <TooltipProvider>
      <DocTasksTable
        rows={rows}
        showCurator
        renderTask={(row) => (
          <span className="whitespace-pre-wrap text-sm">
            {row.task?.trim() ? row.task : <span className="text-muted-foreground">—</span>}
          </span>
        )}
        renderReady={(row) => <DocReadyBadge docReady={row.docReady} />}
        renderStatus={(row) => <DocTaskStatusBadge status={row.status} />}
        renderActions={(row) => (
          <div className="flex items-center justify-end gap-2">
            <FormDocsAction row={row} isDocRole={isDocRole} mutate={formDocs} />
            <SignEdoAction row={row} isDocRole={isDocRole} mutate={signEdo} />
          </div>
        )}
      />
    </TooltipProvider>
  );
}

type FormMutation = ReturnType<typeof useFormDocs>;
type SignMutation = ReturnType<typeof useSignEdo>;

function FormDocsAction({
  row,
  isDocRole,
  mutate,
}: {
  row: DocTaskListItem;
  isDocRole: boolean;
  mutate: FormMutation;
}) {
  // Once formed, this action is replaced by the status badge (no button).
  if (row.status === 'done') return null;
  if (!isDocRole) return null;

  const canForm = row.docReady === 'ready' && (row.task?.trim().length ?? 0) > 0;
  const pending = mutate.isPending && mutate.variables?.id === row.id;

  const button = (
    <Button
      size="sm"
      disabled={!canForm || pending}
      onClick={() => mutate.mutate({ id: row.id, version: row.version })}
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : <FileCheck2 className="size-4" />}
      Сформировать документы
    </Button>
  );

  if (!canForm) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span>{button}</span>
        </TooltipTrigger>
        <TooltipContent>
          Куратор ещё не подготовил задачу (готовность ≠ Готово или пустая задача)
        </TooltipContent>
      </Tooltip>
    );
  }
  return button;
}

function SignEdoAction({
  row,
  isDocRole,
  mutate,
}: {
  row: DocTaskListItem;
  isDocRole: boolean;
  mutate: SignMutation;
}) {
  // Signed → show the badge (both DocRole and FD); no button.
  if (row.edoSigned) {
    return <EdoSignedBadge edoSignedAt={row.edoSignedAt} />;
  }
  // FD sees state read-only — never a clickable sign button.
  if (!isDocRole) return null;

  const canSign = row.status === 'done';
  const pending = mutate.isPending && mutate.variables?.id === row.id;

  const button = (
    <Button
      size="sm"
      variant="secondary"
      disabled={!canSign || pending}
      onClick={() => mutate.mutate({ id: row.id, version: row.version })}
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : <PenLine className="size-4" />}
      Подписать ЭДО
    </Button>
  );

  if (!canSign) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span>{button}</span>
        </TooltipTrigger>
        <TooltipContent>Сначала сформируйте документы</TooltipContent>
      </Tooltip>
    );
  }
  return button;
}
