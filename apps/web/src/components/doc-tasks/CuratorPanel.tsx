import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { type DocTaskListItem, useCuratorPatchDocTask } from '@/lib/api/doc-tasks';
import { DocReadyBadge, DocTaskStatusBadge } from './DocTaskStatusBadge';
import { DocTasksTable } from './DocTasksTable';

/**
 * Curator panel (payroll-icw): editable rows over OWN paid-RUB doc_tasks. Per
 * row a `task` textarea (save on blur when dirty) + a `docReady` Switch
 * (disabled with a tooltip when the live task is empty — the UX guard; the 422
 * toast is the authoritative backstop). The curator never edits `status`.
 */

export function CuratorPanel({ rows }: { rows: DocTaskListItem[] }) {
  const patch = useCuratorPatchDocTask();

  return (
    <TooltipProvider>
      <DocTasksTable
        rows={rows}
        renderTask={(row) => (
          <TaskEditor row={row} isSaving={patch.isPending} mutatePatch={patch} />
        )}
        renderReady={(row) => <ReadyToggle row={row} mutatePatch={patch} />}
        renderStatus={(row) => <DocTaskStatusBadge status={row.status} />}
      />
    </TooltipProvider>
  );
}

type PatchMutation = ReturnType<typeof useCuratorPatchDocTask>;

function TaskEditor({
  row,
  isSaving,
  mutatePatch,
}: {
  row: DocTaskListItem;
  isSaving: boolean;
  mutatePatch: PatchMutation;
}) {
  const [value, setValue] = useState(row.task ?? '');
  const dirty = value !== (row.task ?? '');

  function save() {
    if (!dirty) return;
    mutatePatch.mutate({ id: row.id, version: row.version, patch: { task: value } });
  }

  return (
    <div className="space-y-1">
      <Textarea
        value={value}
        rows={2}
        className="min-h-9"
        placeholder="Опишите задачу по документам"
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
      />
      {dirty ? (
        <Button variant="ghost" size="sm" disabled={isSaving} onClick={save}>
          Сохранить
        </Button>
      ) : null}
    </div>
  );
}

function ReadyToggle({ row, mutatePatch }: { row: DocTaskListItem; mutatePatch: PatchMutation }) {
  const taskEmpty = (row.task ?? '').trim().length === 0;
  const checked = row.docReady === 'ready';

  const onToggle = (next: boolean) => {
    mutatePatch.mutate({
      id: row.id,
      version: row.version,
      patch: { docReady: next ? 'ready' : 'not_ready' },
    });
  };

  // Disabling only blocks the →ready direction: an empty task may still be
  // toggled back to not_ready. When already ready, allow un-readying freely.
  const blockReady = taskEmpty && !checked;

  const control = (
    <div className="flex items-center gap-2">
      <Switch
        checked={checked}
        disabled={blockReady}
        onCheckedChange={onToggle}
        aria-label="Готовность документов"
      />
      <DocReadyBadge docReady={row.docReady} />
    </div>
  );

  if (blockReady) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span>{control}</span>
        </TooltipTrigger>
        <TooltipContent>Заполните задачу, чтобы переключить готовность</TooltipContent>
      </Tooltip>
    );
  }
  return control;
}
