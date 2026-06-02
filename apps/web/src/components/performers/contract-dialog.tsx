import type { Jurisdiction, PerformerContractCreate } from '@payrollinc/shared';
import { useEffect, useState } from 'react';
import { ContractorCombobox } from '@/components/contractors/contractor-combobox';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import type { PerformerContract } from '@/lib/api/performer-contracts';

export function ContractDialog({
  open,
  onOpenChange,
  contract,
  pending,
  serverError,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  contract: PerformerContract | null;
  pending: boolean;
  serverError: string;
  onSubmit: (payload: PerformerContractCreate) => void;
}) {
  const isEdit = contract != null;
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction | ''>('');
  const [contractorId, setContractorId] = useState('');
  const [contractExists, setContractExists] = useState(false);
  const [template, setTemplate] = useState('');
  const [contractDate, setContractDate] = useState('');

  useEffect(() => {
    if (open) {
      setJurisdiction(contract?.jurisdiction ?? '');
      setContractorId(contract?.contractorId ?? '');
      setContractExists(contract?.contractExists ?? false);
      setTemplate(contract?.template ?? '');
      setContractDate(contract?.contractDate ?? '');
    }
  }, [open, contract]);

  const valid = !!jurisdiction && !!contractorId;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Редактировать договор' : 'Новый договор'}</DialogTitle>
          <DialogDescription>
            Договор с признаком «Есть» и совпадающей юрисдикцией нужен для сохранения сплита.
          </DialogDescription>
        </DialogHeader>

        {serverError && (
          <Alert variant="destructive">
            <AlertDescription>{serverError}</AlertDescription>
          </Alert>
        )}

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            onSubmit({
              contractorId,
              jurisdiction: jurisdiction as Jurisdiction,
              contractExists,
              template: template.trim() || null,
              contractDate: contractDate || null,
            });
          }}
        >
          <div className="space-y-2">
            <Label>Юрисдикция</Label>
            <RadioGroup
              className="flex gap-4"
              value={jurisdiction}
              onValueChange={(v) => {
                setJurisdiction(v as Jurisdiction);
                setContractorId(''); // clear stale cross-jurisdiction pairing
              }}
            >
              <Label className="flex items-center gap-2">
                <RadioGroupItem value="RU" /> РФ
              </Label>
              <Label className="flex items-center gap-2">
                <RadioGroupItem value="US" /> США
              </Label>
            </RadioGroup>
          </div>

          <div className="space-y-2">
            <Label>Плательщик (контрагент)</Label>
            <ContractorCombobox
              jurisdiction={jurisdiction}
              value={contractorId}
              onChange={setContractorId}
            />
          </div>

          <div className="flex items-center gap-3">
            <Switch
              checked={contractExists}
              onCheckedChange={setContractExists}
              id="contract-exists"
            />
            <Label htmlFor="contract-exists">Договор подписан</Label>
          </div>

          <div className="space-y-2">
            <Label htmlFor="contract-template">Шаблон</Label>
            <Input
              id="contract-template"
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              placeholder="напр. Стандартный NDA"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="contract-date">Дата договора</Label>
            <Input
              id="contract-date"
              type="date"
              value={contractDate}
              onChange={(e) => setContractDate(e.target.value)}
            />
          </div>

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
