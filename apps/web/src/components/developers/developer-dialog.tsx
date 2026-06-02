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

/** Add/rename dialog for a developer (single field: name). */
export function DeveloperDialog({
  open,
  onOpenChange,
  mode,
  initialName = '',
  pending,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  mode: 'create' | 'rename';
  initialName?: string;
  pending: boolean;
  onSubmit: (name: string) => void;
}) {
  const [name, setName] = useState(initialName);

  useEffect(() => {
    if (open) setName(initialName);
  }, [open, initialName]);

  const trimmed = name.trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{mode === 'create' ? 'Новый разработчик' : 'Переименовать'}</DialogTitle>
          <DialogDescription>
            {mode === 'create'
              ? 'Добавьте разработчика в справочник.'
              : 'Измените имя разработчика.'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed) onSubmit(trimmed);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="developer-name">Имя</Label>
            {/* biome-ignore lint/a11y/noAutofocus: a single-field dialog focuses its only input */}
            <Input
              id="developer-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ФИО разработчика"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Отмена
            </Button>
            <Button type="submit" disabled={!trimmed || pending}>
              {pending ? 'Сохраняем…' : 'Сохранить'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
