import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';

/** A controlled string field with a label. */
export function Field({
  id,
  label,
  value,
  onChange,
  placeholder,
  className,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

const RU_ORG_FORMS = ['ИП', 'ООО'] as const;
const US_ORG_FORMS = ['LLC', 'INC', 'Other'] as const;

export type ContractorFormState = Record<string, string>;

export function RuFields({
  state,
  set,
}: {
  state: ContractorFormState;
  set: (key: string, v: string) => void;
}) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
      <div>
        <Label htmlFor="ru-orgForm">Форма</Label>
        <Select value={state.orgForm ?? ''} onValueChange={(v) => set('orgForm', v)}>
          <SelectTrigger id="ru-orgForm">
            <SelectValue placeholder="Выберите форму" />
          </SelectTrigger>
          <SelectContent>
            {RU_ORG_FORMS.map((f) => (
              <SelectItem key={f} value={f}>
                {f}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Field
        id="ru-companyName"
        label="Название"
        className="md:col-span-2"
        value={state.companyName ?? ''}
        onChange={(v) => set('companyName', v)}
      />
      <Field
        id="ru-phone"
        label="Телефон"
        value={state.ruPhone ?? ''}
        onChange={(v) => set('ruPhone', v)}
      />
      <Field
        id="ru-email"
        label="E-mail"
        value={state.ruEmail ?? ''}
        onChange={(v) => set('ruEmail', v)}
      />
      <div className="md:col-span-2">
        <p className="text-sm font-medium text-muted-foreground">Банковские реквизиты</p>
        <Separator className="my-2" />
      </div>
      <Field
        id="ru-bankName"
        label="Банк"
        value={state.ruBankName ?? ''}
        onChange={(v) => set('ruBankName', v)}
      />
      <Field
        id="ru-account"
        label="Счёт"
        value={state.ruBankAccount ?? ''}
        onChange={(v) => set('ruBankAccount', v)}
      />
      <Field
        id="ru-bik"
        label="БИК"
        value={state.ruBankBik ?? ''}
        onChange={(v) => set('ruBankBik', v)}
      />
      <Field
        id="ru-corr"
        label="Корр. счёт"
        value={state.ruBankCorrAccount ?? ''}
        onChange={(v) => set('ruBankCorrAccount', v)}
      />
      <Field
        id="ru-address"
        label="Адрес"
        className="md:col-span-2"
        value={state.ruAddress ?? ''}
        onChange={(v) => set('ruAddress', v)}
      />
    </div>
  );
}

export function UsFields({
  state,
  set,
}: {
  state: ContractorFormState;
  set: (key: string, v: string) => void;
}) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
      <div>
        <Label htmlFor="us-orgForm">Форма</Label>
        <Select value={state.usOrgForm ?? ''} onValueChange={(v) => set('usOrgForm', v)}>
          <SelectTrigger id="us-orgForm">
            <SelectValue placeholder="Выберите форму" />
          </SelectTrigger>
          <SelectContent>
            {US_ORG_FORMS.map((f) => (
              <SelectItem key={f} value={f}>
                {f}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Field
        id="us-companyName"
        label="Название"
        className="md:col-span-2"
        value={state.usCompanyName ?? ''}
        onChange={(v) => set('usCompanyName', v)}
      />
      <Field
        id="us-regAuthority"
        label="Регистрирующий орган"
        value={state.usRegAuthority ?? ''}
        onChange={(v) => set('usRegAuthority', v)}
      />
      <Field
        id="us-fullName"
        label="ФИО"
        value={state.usFullName ?? ''}
        onChange={(v) => set('usFullName', v)}
      />
      <Field
        id="us-beneficiary"
        label="Бенефициар"
        value={state.usBeneficiary ?? ''}
        onChange={(v) => set('usBeneficiary', v)}
      />
      <div className="md:col-span-2">
        <p className="text-sm font-medium text-muted-foreground">Банковские реквизиты</p>
        <Separator className="my-2" />
      </div>
      <Field
        id="us-bank"
        label="Банк"
        value={state.usBank ?? ''}
        onChange={(v) => set('usBank', v)}
      />
      <Field
        id="us-swift"
        label="SWIFT"
        value={state.usSwift ?? ''}
        onChange={(v) => set('usSwift', v)}
      />
      <Field
        id="us-iban"
        label="IBAN"
        value={state.usIban ?? ''}
        onChange={(v) => set('usIban', v)}
      />
    </div>
  );
}
