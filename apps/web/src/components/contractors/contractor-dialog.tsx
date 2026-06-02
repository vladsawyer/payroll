import type { ContractorCreate, Jurisdiction } from '@payrollinc/shared';
import { useEffect, useState } from 'react';
import {
  type ContractorFormState,
  RuFields,
  UsFields,
} from '@/components/contractors/contractor-fields';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import type { Contractor } from '@/lib/api/contractors';
import { cn } from '@/lib/utils';

const RU_KEYS = [
  'orgForm',
  'companyName',
  'ruPhone',
  'ruEmail',
  'ruBankAccount',
  'ruBankBik',
  'ruBankCorrAccount',
  'ruBankName',
  'ruAddress',
] as const;
const US_KEYS = [
  'usOrgForm',
  'usCompanyName',
  'usRegAuthority',
  'usBank',
  'usBeneficiary',
  'usSwift',
  'usIban',
  'usFullName',
] as const;

function hydrate(contractor: Contractor | null): {
  jurisdiction: Jurisdiction;
  state: ContractorFormState;
} {
  if (!contractor) return { jurisdiction: 'RU', state: {} };
  const state: ContractorFormState = {};
  const keys = contractor.jurisdiction === 'RU' ? RU_KEYS : US_KEYS;
  for (const k of keys) {
    const v = (contractor as Record<string, unknown>)[k];
    if (typeof v === 'string') state[k] = v;
  }
  return { jurisdiction: contractor.jurisdiction, state };
}

/** Build a discriminated-union create payload from the active block. */
function toPayload(jurisdiction: Jurisdiction, state: ContractorFormState): ContractorCreate {
  const keys = jurisdiction === 'RU' ? RU_KEYS : US_KEYS;
  const out: Record<string, unknown> = { jurisdiction };
  for (const k of keys) {
    const v = state[k]?.trim();
    if (v) out[k] = v;
  }
  return out as ContractorCreate;
}

export function ContractorDialog({
  open,
  onOpenChange,
  contractor,
  pending,
  serverError,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  contractor: Contractor | null;
  pending: boolean;
  serverError: string;
  onSubmit: (payload: ContractorCreate) => void;
}) {
  const isEdit = contractor != null;
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction>('RU');
  const [state, setState] = useState<ContractorFormState>({});

  useEffect(() => {
    if (open) {
      const h = hydrate(contractor);
      setJurisdiction(h.jurisdiction);
      setState(h.state);
    }
  }, [open, contractor]);

  const set = (key: string, v: string) => setState((s) => ({ ...s, [key]: v }));

  const nameField = jurisdiction === 'RU' ? state.companyName : state.usCompanyName;
  const orgField = jurisdiction === 'RU' ? state.orgForm : state.usOrgForm;
  const valid = !!nameField?.trim() && !!orgField?.trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Редактировать плательщика' : 'Новый плательщик'}</DialogTitle>
          <DialogDescription>Плательщик относится к одной юрисдикции.</DialogDescription>
        </DialogHeader>

        {serverError && (
          <Alert variant="destructive">
            <AlertDescription>{serverError}</AlertDescription>
          </Alert>
        )}

        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onSubmit(toPayload(jurisdiction, state));
          }}
        >
          <div className="space-y-2">
            <Label>Юрисдикция</Label>
            <RadioGroup
              className="grid grid-cols-2 gap-3"
              value={jurisdiction}
              onValueChange={(v) => {
                if (isEdit) return; // jurisdiction is fixed in edit mode
                setJurisdiction(v as Jurisdiction);
                setState({}); // reset the other block to avoid a stale XOR violation
              }}
            >
              {(['RU', 'US'] as const).map((j) => (
                <Label
                  key={j}
                  className={cn(
                    'border rounded-md p-3 cursor-pointer flex items-center gap-2',
                    jurisdiction === j && 'border-primary ring-1 ring-ring',
                    isEdit && 'opacity-60 cursor-not-allowed'
                  )}
                >
                  <RadioGroupItem value={j} disabled={isEdit} />
                  {j === 'RU' ? 'РФ' : 'США'}
                </Label>
              ))}
            </RadioGroup>
            {isEdit && (
              <p className="text-xs text-muted-foreground">Юрисдикция задаётся при создании.</p>
            )}
          </div>

          {jurisdiction === 'RU' ? (
            <RuFields state={state} set={set} />
          ) : (
            <UsFields state={state} set={set} />
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Отмена
            </Button>
            <Button type="submit" disabled={!valid || pending}>
              {pending ? 'Сохраняем…' : 'Сохранить'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
