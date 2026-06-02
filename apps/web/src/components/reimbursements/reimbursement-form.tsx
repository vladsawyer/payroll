import {
  type CreateReimbursementInput,
  createReimbursementInput,
  type ReimbCategory,
} from '@payrollinc/shared';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { listDevelopers } from '@/lib/api/developers';
import { listProjects, projectKeys } from '@/lib/api/projects';
import { CATEGORY_LABELS, CATEGORY_ORDER } from './reimbursement-categories';

/**
 * Create/edit reimbursement form (F-24). OWNED HERE — reused by payroll-ubx and
 * any future surface; keep the props stable. Mode-agnostic: the Dialog wrapper
 * lives in the route, the fields live here. Client-side validation mirrors the
 * server `createReimbursementInput` superRefine (other ⇒ other_text).
 */

const CURRENCIES = ['RUB', 'USD', 'EUR'];

export type ReimbursementFormValues = CreateReimbursementInput;

const EMPTY: ReimbursementFormValues = {
  dev_id: '',
  project_id: '',
  category: 'flight',
  amount: '',
  currency: 'RUB',
  description: '',
  desired_pay_date: undefined,
  other_text: '',
};

export function ReimbursementForm({
  mode,
  defaultValues,
  isSubmitting,
  onSubmit,
  onCancel,
}: {
  mode: 'create' | 'edit';
  defaultValues?: Partial<ReimbursementFormValues>;
  isSubmitting: boolean;
  onSubmit: (values: ReimbursementFormValues) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<ReimbursementFormValues>({ ...EMPTY, ...defaultValues });
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when defaults change
  useEffect(() => {
    setValues({ ...EMPTY, ...defaultValues });
    setError(null);
  }, [defaultValues]);

  const developers = useQuery({
    queryKey: ['developers', { q: undefined, includeDeleted: false }],
    queryFn: () => listDevelopers({}),
  });
  const projects = useQuery({
    queryKey: projectKeys.list(undefined),
    queryFn: () => listProjects(),
  });

  function set<K extends keyof ReimbursementFormValues>(key: K, v: ReimbursementFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: v }));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const candidate: ReimbursementFormValues = {
      ...values,
      description: values.description || undefined,
      other_text: values.category === 'other' ? values.other_text : undefined,
      desired_pay_date: values.desired_pay_date || undefined,
    };
    const parsed = createReimbursementInput.safeParse(candidate);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Проверьте поля формы');
      return;
    }
    setError(null);
    onSubmit(parsed.data);
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      <div className="space-y-2">
        <Label htmlFor="reimb-dev">Разработчик</Label>
        <Select value={values.dev_id} onValueChange={(v) => set('dev_id', v)}>
          <SelectTrigger id="reimb-dev">
            <SelectValue placeholder="Выберите разработчика" />
          </SelectTrigger>
          <SelectContent>
            {developers.data?.developers.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label htmlFor="reimb-project">Проект</Label>
        <Select value={values.project_id} onValueChange={(v) => set('project_id', v)}>
          <SelectTrigger id="reimb-project">
            <SelectValue placeholder="Выберите проект" />
          </SelectTrigger>
          <SelectContent>
            {projects.data?.projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label htmlFor="reimb-category">Категория</Label>
        <Select value={values.category} onValueChange={(v) => set('category', v as ReimbCategory)}>
          <SelectTrigger id="reimb-category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CATEGORY_ORDER.map((c) => (
              <SelectItem key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {values.category === 'other' ? (
        <div className="space-y-2">
          <Label htmlFor="reimb-other">Описание категории *</Label>
          <Input
            id="reimb-other"
            value={values.other_text ?? ''}
            onChange={(e) => set('other_text', e.target.value)}
            placeholder="Уточните категорию «Другое»"
          />
        </div>
      ) : null}

      <div className="grid grid-cols-[1fr_120px] gap-2">
        <div className="space-y-2">
          <Label htmlFor="reimb-amount">Сумма</Label>
          <Input
            id="reimb-amount"
            inputMode="decimal"
            className="text-right"
            value={values.amount}
            onChange={(e) => set('amount', e.target.value)}
            placeholder="0.00"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="reimb-currency">Валюта</Label>
          <Select value={values.currency} onValueChange={(v) => set('currency', v)}>
            <SelectTrigger id="reimb-currency">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CURRENCIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="reimb-date">Желаемая дата выплаты</Label>
        <Input
          id="reimb-date"
          type="date"
          value={values.desired_pay_date ?? ''}
          onChange={(e) => set('desired_pay_date', e.target.value || undefined)}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="reimb-description">Комментарий</Label>
        <Textarea
          id="reimb-description"
          rows={3}
          value={values.description ?? ''}
          onChange={(e) => set('description', e.target.value)}
          placeholder="Необязательно"
        />
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Отмена
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : null}
          {mode === 'create' ? 'Создать' : 'Сохранить'}
        </Button>
      </DialogFooter>
    </form>
  );
}
