import { Check, Plus } from 'lucide-react';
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
import { cn } from '@/lib/utils';

/**
 * Currency-activate combobox (Popover + Command) over the cbr_currencies
 * dictionary. Already-active codes are shown with a Check and disabled so a
 * currency can't be double-added. «Основные» (RUB/USD/EUR) are pinned on top.
 */

export type CbrCurrencyOption = { code: string; name: string };

const PINNED = ['RUB', 'USD', 'EUR'];

export function CurrencyPicker({
  options,
  activeCodes,
  onSelect,
  disabled,
}: {
  options: CbrCurrencyOption[];
  activeCodes: string[];
  onSelect: (code: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const active = new Set(activeCodes);
  const pinned = options.filter((o) => PINNED.includes(o.code));
  const rest = options
    .filter((o) => !PINNED.includes(o.code))
    .sort((a, b) => a.code.localeCompare(b.code));

  const renderItem = (o: CbrCurrencyOption) => {
    const isActive = active.has(o.code);
    return (
      <CommandItem
        key={o.code}
        value={`${o.code} ${o.name}`}
        disabled={isActive}
        onSelect={() => {
          onSelect(o.code);
          setOpen(false);
        }}
      >
        <span className="font-mono mr-2">{o.code}</span>
        <span className="text-muted-foreground truncate">{o.name}</span>
        {isActive && <Check className="ml-auto h-4 w-4 opacity-60" />}
      </CommandItem>
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          <Plus className="h-4 w-4 mr-2" /> Добавить валюту
        </Button>
      </PopoverTrigger>
      <PopoverContent className={cn('p-0 w-72')} align="end">
        <Command>
          <CommandInput placeholder="Поиск валюты…" />
          <CommandList>
            <CommandEmpty>Валюта не найдена</CommandEmpty>
            {pinned.length > 0 && (
              <CommandGroup heading="Основные">{pinned.map(renderItem)}</CommandGroup>
            )}
            <CommandGroup heading="Все валюты">{rest.map(renderItem)}</CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
