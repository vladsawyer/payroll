import type { PerformerCreate } from '@payrollinc/shared';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { Performer } from '@/lib/api/performers';
import { fieldLabel, RU_FORM_KEYS, US_FORM_KEYS } from '@/lib/field-labels';
import { cn } from '@/lib/utils';

const RU_ORG_FORMS = ['Самозанятый', 'ИП', 'ООО', 'ФЛ'] as const;
const US_ORG_FORMS = ['LLC', 'Sole Proprietorship', 'INC', 'Other'] as const;

type State = Record<string, string>;

/** Camel-keyed state seeded from an existing performer (edit) or empty (create). */
function initialState(p?: Performer): State {
  const s: State = {};
  if (!p) return s;
  for (const key of [...RU_FORM_KEYS, ...US_FORM_KEYS, 'workEmail'] as const) {
    const v = (p as Record<string, unknown>)[key];
    if (typeof v === 'string') s[key] = v;
  }
  return s;
}

/** Build the request payload: only non-empty fields, org forms as enums. */
function buildPayload(state: State, edoEnabled: boolean): PerformerCreate {
  const out: Record<string, unknown> = { edoEnabled };
  for (const key of [...RU_FORM_KEYS, ...US_FORM_KEYS, 'workEmail'] as const) {
    const v = state[key]?.trim();
    if (v) out[key] = v;
  }
  return out as PerformerCreate;
}

function TextField({
  apiKey,
  state,
  set,
  className,
}: {
  apiKey: string;
  state: State;
  set: (k: string, v: string) => void;
  className?: string;
}) {
  return (
    <div className={className}>
      <Label htmlFor={`f-${apiKey}`}>{fieldLabel(apiKey)}</Label>
      <Input
        id={`f-${apiKey}`}
        value={state[apiKey] ?? ''}
        onChange={(e) => set(apiKey, e.target.value)}
      />
    </div>
  );
}

export function PerformerForm({
  mode,
  performer,
  pending,
  onSubmit,
  onCancel,
}: {
  mode: 'create' | 'edit';
  performer?: Performer;
  pending: boolean;
  onSubmit: (payload: PerformerCreate) => void;
  onCancel: () => void;
}) {
  const [state, setState] = useState<State>(() => initialState(performer));
  const [edoEnabled, setEdoEnabled] = useState<boolean>(performer?.edoEnabled ?? false);
  const set = (k: string, v: string) => setState((s) => ({ ...s, [k]: v }));

  const hasRuValues = RU_FORM_KEYS.some((k) => state[k]?.trim());
  const hasUsValues = US_FORM_KEYS.some((k) => state[k]?.trim());

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(buildPayload(state, edoEnabled));
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle>Основное</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          <TextField apiKey="workEmail" state={state} set={set} />
          <div className="flex items-center gap-3 pt-6">
            <Switch checked={edoEnabled} onCheckedChange={setEdoEnabled} id="f-edo" />
            <Label htmlFor="f-edo">ЭДО подключён</Label>
          </div>
        </CardContent>
      </Card>

      <Card className={cn('border-l-4', hasRuValues ? 'border-l-primary' : 'border-l-transparent')}>
        <CardHeader>
          <CardTitle>Блок РФ</CardTitle>
          <CardDescription>Заполняется для резидентов РФ. Можно оставить пустым.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          <div>
            <Label htmlFor="f-orgForm">{fieldLabel('orgForm')}</Label>
            <Select value={state.orgForm ?? ''} onValueChange={(v) => set('orgForm', v)}>
              <SelectTrigger id="f-orgForm">
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {RU_ORG_FORMS.map((f) => (
                  <SelectItem key={f} value={f}>
                    {f}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-1">Определяет наличие блока РФ</p>
          </div>
          {RU_FORM_KEYS.filter((k) => k !== 'orgForm').map((key) => (
            <TextField key={key} apiKey={key} state={state} set={set} />
          ))}
        </CardContent>
      </Card>

      <Card className={cn('border-l-4', hasUsValues ? 'border-l-primary' : 'border-l-transparent')}>
        <CardHeader>
          <CardTitle>Блок США</CardTitle>
          <CardDescription>Заполняется для резидентов США. Можно оставить пустым.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          <div>
            <Label htmlFor="f-usOrgForm">{fieldLabel('usOrgForm')}</Label>
            <Select value={state.usOrgForm ?? ''} onValueChange={(v) => set('usOrgForm', v)}>
              <SelectTrigger id="f-usOrgForm">
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {US_ORG_FORMS.map((f) => (
                  <SelectItem key={f} value={f}>
                    {f}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-1">Определяет наличие блока США</p>
          </div>
          {US_FORM_KEYS.filter((k) => k !== 'usOrgForm').map((key) => (
            <TextField key={key} apiKey={key} state={state} set={set} />
          ))}
        </CardContent>
      </Card>

      <div className="sticky bottom-0 flex justify-end gap-3 border-t bg-background/80 backdrop-blur py-4">
        <Button type="button" variant="outline" onClick={onCancel}>
          Отмена
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? 'Сохраняем…' : mode === 'create' ? 'Создать' : 'Сохранить'}
        </Button>
      </div>
    </form>
  );
}
