import type { Jurisdiction } from '@payrollinc/shared';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useContractors } from '@/lib/api/contractors';
import { cn } from '@/lib/utils';

/**
 * Contractor picker filtered by jurisdiction (UR-10). Disabled until a
 * jurisdiction is chosen. Option labels use the server `displayName`
 * (displayContractor). Shared with the contracts sub-form.
 */
export function ContractorCombobox({
  jurisdiction,
  value,
  onChange,
}: {
  jurisdiction: Jurisdiction | '';
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { data } = useContractors(jurisdiction ? { jurisdiction } : { jurisdiction: undefined });
  const options = jurisdiction ? (data?.contractors ?? []) : [];
  const selected = options.find((o) => o.id === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          // biome-ignore lint/a11y/useSemanticElements: shadcn combobox pattern
          role="combobox"
          aria-expanded={open}
          disabled={!jurisdiction}
          className="w-full justify-between font-normal"
        >
          {selected?.displayName ??
            (jurisdiction ? 'Выберите плательщика' : 'Сначала выберите юрисдикцию')}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0">
        <Command>
          <CommandInput placeholder="Поиск плательщика…" />
          <CommandList>
            <CommandEmpty>Ничего не найдено.</CommandEmpty>
            <CommandGroup>
              {options.map((o) => (
                <CommandItem
                  key={o.id}
                  value={o.displayName}
                  onSelect={() => {
                    onChange(o.id);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={cn('mr-2 h-4 w-4', value === o.id ? 'opacity-100' : 'opacity-0')}
                  />
                  {o.displayName}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
