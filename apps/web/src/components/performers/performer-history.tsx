import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { SnapshotDiffTable } from '@/components/performers/snapshot-diff-table';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { getPerformerDiff, usePerformerHistory } from '@/lib/api/performers';
import { cn } from '@/lib/utils';

function fmt(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU');
}

/** Two-pane PII history: a version timeline on the left, the field diff on the right. */
export function PerformerHistory({ performerId }: { performerId: string }) {
  const historyQuery = usePerformerHistory(performerId);
  const history = useMemo(() => historyQuery.data?.history ?? [], [historyQuery.data]);

  const [from, setFrom] = useState<string>('');
  const [to, setTo] = useState<string>('');
  const [onlyChanged, setOnlyChanged] = useState(true);

  // Default: compare the previous version (from) → current (to).
  useEffect(() => {
    if (history.length >= 2 && !to) {
      setTo(history[0].id);
      setFrom(history[1].id);
    }
  }, [history, to]);

  const diffQuery = useQuery({
    queryKey: ['performer-diff', performerId, from, to],
    queryFn: () => getPerformerDiff(performerId, from, to),
    enabled: !!from && !!to,
  });

  if (historyQuery.isLoading) {
    return (
      <div className="grid grid-cols-[280px_1fr] gap-6">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (historyQuery.isError) {
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex items-center justify-between">
          Не удалось загрузить историю.
          <Button variant="outline" size="sm" onClick={() => historyQuery.refetch()}>
            Повторить
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (history.length <= 1) {
    return (
      <Alert>
        <AlertDescription>
          Это первая сохранённая версия — сравнивать пока не с чем.
        </AlertDescription>
      </Alert>
    );
  }

  const total = history.length;

  return (
    <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-6">
      <ScrollArea className="h-[28rem] rounded-md border p-2">
        <div className="space-y-1">
          {history.map((h, idx) => {
            const version = total - idx; // newest = highest version label
            const selected = h.id === to || h.id === from;
            return (
              <button
                key={h.id}
                type="button"
                onClick={() => setTo(h.id)}
                onDoubleClick={() => setFrom(h.id)}
                className={cn(
                  'w-full text-left rounded-md p-2 text-sm hover:bg-muted focus-visible:ring-1 focus-visible:ring-ring',
                  selected && 'bg-muted'
                )}
              >
                <div className="flex items-center justify-between">
                  <span>{fmt(h.savedAt)}</span>
                  <Badge variant="outline">v{version}</Badge>
                </div>
                {idx === 0 && <Badge className="mt-1">текущая</Badge>}
              </button>
            );
          })}
        </div>
      </ScrollArea>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Выберите версию (клик) и базу для сравнения (двойной клик).
          </p>
          <Label className="flex items-center gap-2 text-sm">
            <Switch checked={onlyChanged} onCheckedChange={setOnlyChanged} />
            Только изменённые
          </Label>
        </div>
        {diffQuery.isLoading ? (
          <Skeleton className="h-48" />
        ) : diffQuery.data ? (
          <SnapshotDiffTable diff={diffQuery.data.diff} onlyChanged={onlyChanged} />
        ) : (
          <p className="text-muted-foreground">Выберите две версии для сравнения.</p>
        )}
      </div>
    </div>
  );
}
