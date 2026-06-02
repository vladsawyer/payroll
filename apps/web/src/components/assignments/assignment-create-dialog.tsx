import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ApiError } from '@/lib/api';
import type { CreateAssignmentBody } from '@/lib/api/assignments';

/**
 * Create-assignment dialog. The load-bearing UX detail is the INV-1 422-dup
 * path: on a duplicate (dev, project, role), the message is shown inline under
 * the Роль field and the dialog stays open with inputs intact.
 */

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onSubmit: (body: CreateAssignmentBody, onDuplicate: () => void) => void;
};

const MONEY_RE = /^\d+(\.\d{1,4})?$/;
const CUR_RE = /^[A-Za-z]{3}$/;
const empty = {
  dev_id: '',
  project_id: '',
  role: '',
  rate_type: 'monthly' as 'monthly' | 'hourly',
  rate: '',
  rate_currency: 'USD',
  payout_currency: 'USD',
};

export function AssignmentCreateDialog({ open, onOpenChange, pending, onSubmit }: Props) {
  const [form, setForm] = useState(empty);
  const [dupError, setDupError] = useState('');
  const [fieldError, setFieldError] = useState('');

  useEffect(() => {
    if (open) {
      setForm(empty);
      setDupError('');
      setFieldError('');
    }
  }, [open]);

  const set = (k: keyof typeof form, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setDupError('');
    setFieldError('');
  };

  const submit = () => {
    if (!form.dev_id.trim() || !form.project_id.trim() || !form.role.trim()) {
      setFieldError('Разработчик, проект и роль обязательны');
      return;
    }
    if (!MONEY_RE.test(form.rate)) {
      setFieldError('Ставка должна быть положительным числом');
      return;
    }
    if (!CUR_RE.test(form.rate_currency) || !CUR_RE.test(form.payout_currency)) {
      setFieldError('Валюта — 3-буквенный код (например USD)');
      return;
    }
    onSubmit(
      {
        dev_id: form.dev_id.trim(),
        project_id: form.project_id.trim(),
        role: form.role.trim(),
        rate_type: form.rate_type,
        rate: form.rate,
        rate_currency: form.rate_currency.toUpperCase(),
        payout_currency: form.payout_currency.toUpperCase(),
      },
      () => setDupError('Назначение для этого разработчика, проекта и роли уже существует')
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Новое назначение</DialogTitle>
          <DialogDescription>Разработчик · Проект · Роль — ставка и плательщик</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="a-dev">Разработчик (ID)</Label>
            <Input id="a-dev" value={form.dev_id} onChange={(e) => set('dev_id', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="a-proj">Проект (ID)</Label>
            <Input
              id="a-proj"
              value={form.project_id}
              onChange={(e) => set('project_id', e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="a-role">Роль</Label>
            <Input
              id="a-role"
              value={form.role}
              placeholder="Например: Backend-разработчик"
              onChange={(e) => set('role', e.target.value)}
              aria-invalid={dupError ? true : undefined}
            />
            {dupError && (
              <p className="text-destructive text-xs" role="alert">
                {dupError}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Вид</Label>
            <Select value={form.rate_type} onValueChange={(v) => set('rate_type', v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="monthly">Месячная</SelectItem>
                <SelectItem value="hourly">Почасовая</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="a-rate">Ставка</Label>
            <Input
              id="a-rate"
              inputMode="decimal"
              value={form.rate}
              onChange={(e) => set('rate', e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="a-rcur">Валюта ставки</Label>
            <Input
              id="a-rcur"
              maxLength={3}
              value={form.rate_currency}
              onChange={(e) => set('rate_currency', e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="a-pcur">Валюта выплаты</Label>
            <Input
              id="a-pcur"
              maxLength={3}
              value={form.payout_currency}
              onChange={(e) => set('payout_currency', e.target.value)}
            />
          </div>
        </div>
        {fieldError && (
          <p className="text-destructive text-sm" role="alert">
            {fieldError}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Отмена
          </Button>
          <Button onClick={submit} disabled={pending}>
            {pending ? 'Сохранение…' : 'Создать'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Branch a create error: returns true when it was the INV-1 422 duplicate. */
export function isDuplicateError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 422;
}
