import type { ChargeTarget } from '@payrollinc/shared';
import { Building2, FolderKanban } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * Charge-target (project|company) select (F-25). ADDED HERE (payroll-ubx),
 * reused by the approve dialog, the inline edit, and read-only in the project
 * tab (payroll-uwx). `readOnly` renders a `Badge` with the ru label + icon.
 */

export const CHARGE_TARGET_LABELS: Record<ChargeTarget, string> = {
  project: 'На проект',
  company: 'На компанию',
};

const ICONS: Record<ChargeTarget, typeof Building2> = {
  project: FolderKanban,
  company: Building2,
};

export function ChargeTargetSelect({
  value,
  onChange,
  readOnly,
  disabled,
}: {
  value: ChargeTarget | null;
  onChange?: (v: ChargeTarget) => void;
  readOnly?: boolean;
  disabled?: boolean;
}) {
  if (readOnly) {
    if (!value) return <span className="text-muted-foreground">—</span>;
    const Icon = ICONS[value];
    return (
      <Badge variant="outline">
        <Icon className="size-3" />
        {CHARGE_TARGET_LABELS[value]}
      </Badge>
    );
  }

  return (
    <Select
      value={value ?? undefined}
      onValueChange={(v) => onChange?.(v as ChargeTarget)}
      disabled={disabled}
    >
      <SelectTrigger>
        <SelectValue placeholder="Выберите источник списания" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="project">{CHARGE_TARGET_LABELS.project}</SelectItem>
        <SelectItem value="company">{CHARGE_TARGET_LABELS.company}</SelectItem>
      </SelectContent>
    </Select>
  );
}
