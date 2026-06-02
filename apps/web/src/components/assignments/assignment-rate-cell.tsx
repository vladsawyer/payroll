import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * Inline rate-edit cell (UR-13 → PATCH /:id/rate). Read↔edit toggle; commit on
 * Enter/blur, cancel on Esc. The rate is a STRING decimal (money.ts contract) —
 * never JS float. Empty/non-decimal is rejected inline; the mutation is not fired.
 */

const MONEY_RE = /^\d+(\.\d{1,4})?$/;

type Props = {
  rate: string;
  currency: string;
  pending: boolean;
  onCommit: (rate: string) => void;
};

export function AssignmentRateCell({ rate, currency, pending, onCommit }: Props) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(rate);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      setValue(rate);
      setError('');
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing, rate]);

  const commit = () => {
    const v = value.trim();
    if (!MONEY_RE.test(v) || Number(v) <= 0) {
      setError('Введите положительное число');
      return;
    }
    setEditing(false);
    if (v !== rate) onCommit(v);
  };

  if (!editing) {
    return (
      <button
        type="button"
        className={cn(
          'w-full text-right tabular-nums rounded px-1 py-0.5 hover:bg-muted/50',
          'cursor-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
        )}
        onClick={() => setEditing(true)}
        aria-label={`Изменить ставку (${rate} ${currency})`}
        disabled={pending}
      >
        {rate}
      </button>
    );
  }

  return (
    <div className="space-y-1">
      <Input
        ref={inputRef}
        inputMode="decimal"
        className="h-8 text-right tabular-nums"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setError('');
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            setEditing(false);
            setError('');
          }
        }}
      />
      {error && <p className="text-destructive text-xs">{error}</p>}
    </div>
  );
}
