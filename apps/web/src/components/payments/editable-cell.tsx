import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';

/**
 * A quiet click-to-edit cell (8uk §Design) for worked / adjustment / comment.
 * Borderless until focused; commits on blur or Enter, reverts on Escape. Only
 * rendered when the row is unlocked — locked cells render read-only text upstream.
 */

export function EditableCell({
  value,
  numeric,
  pending,
  onCommit,
  align = 'left',
}: {
  value: string;
  numeric?: boolean;
  pending?: boolean;
  onCommit: (next: string) => void;
  align?: 'left' | 'right';
}) {
  const [draft, setDraft] = useState(value);

  // Keep the draft in sync when the upstream value changes (e.g. after refetch).
  useEffect(() => {
    setDraft(value);
  }, [value]);

  function commit() {
    if (draft !== value) {
      onCommit(draft);
    }
  }

  return (
    <div className="relative inline-flex items-center">
      <Input
        value={draft}
        inputMode={numeric ? 'decimal' : 'text'}
        aria-busy={pending}
        disabled={pending}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(value);
            e.currentTarget.blur();
          }
        }}
        className={`h-8 border-transparent bg-transparent px-2 -mx-2 hover:bg-muted/40 focus-visible:bg-background focus-visible:border-input ${
          numeric || align === 'right' ? 'text-right tabular-nums' : ''
        }`}
      />
      {pending ? (
        <Loader2 className="absolute right-1 size-3 animate-spin text-muted-foreground" />
      ) : null}
    </div>
  );
}
