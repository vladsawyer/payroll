import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Building2, Loader2, MoreHorizontal, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { DataTableSkeleton } from '@/components/data-table-skeleton';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api';
import {
  type Client,
  type CreateClientBody,
  clientKeys,
  createClient,
  deleteClient,
  listClients,
} from '@/lib/api/clients';

export const Route = createFileRoute('/__authenticated/clients/')({
  component: ClientsPage,
});

function ClientsPage() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: clientKeys.list(), queryFn: listClients });
  const [createOpen, setCreateOpen] = useState(false);

  const createMut = useMutation({
    mutationFn: (body: CreateClientBody) => createClient(body),
    onSuccess: () => {
      toast.success('Заказчик сохранён');
      qc.invalidateQueries({ queryKey: clientKeys.all });
      setCreateOpen(false);
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : 'Не удалось сохранить заказчика'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteClient(id),
    onSuccess: () => {
      toast.success('Заказчик удалён');
      qc.invalidateQueries({ queryKey: clientKeys.all });
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : 'Не удалось удалить заказчика'),
  });

  const clients = query.data?.clients ?? [];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <PageHeader
        title="Заказчики"
        description="Общий справочник, доступен всем кураторам"
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" /> Добавить заказчика
          </Button>
        }
      />

      {query.isLoading ? (
        <DataTableSkeleton />
      ) : query.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between">
            Не удалось загрузить заказчиков.
            <Button variant="outline" size="sm" onClick={() => query.refetch()}>
              Повторить
            </Button>
          </AlertDescription>
        </Alert>
      ) : clients.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="Пока нет заказчиков"
          description="Добавьте первого заказчика, чтобы начать."
          action={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> Добавить заказчика
            </Button>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Название</TableHead>
                <TableHead>Валюта по умолчанию</TableHead>
                <TableHead>Описание</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {clients.map((c: Client) => (
                <TableRow key={c.id} className="hover:bg-muted/50">
                  <TableCell className="font-medium">
                    <Link
                      to="/clients/$clientId"
                      params={{ clientId: c.id }}
                      className="hover:underline"
                    >
                      {c.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {c.defaultCurrency ? (
                      <Badge variant="secondary">{c.defaultCurrency}</Badge>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-xs truncate text-muted-foreground">
                    {c.description ?? '—'}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-8">
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem asChild>
                          <Link to="/clients/$clientId" params={{ clientId: c.id }}>
                            Открыть
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="text-destructive"
                          onClick={() => deleteMut.mutate(c.id)}
                        >
                          Удалить
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <ClientFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        pending={createMut.isPending}
        onSubmit={(body) => createMut.mutate(body)}
      />
    </div>
  );
}

export function ClientFormDialog({
  open,
  onOpenChange,
  pending,
  initial,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  pending: boolean;
  initial?: Client;
  onSubmit: (body: CreateClientBody) => void;
}) {
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    if (open) {
      setName(initial?.name ?? '');
      setCurrency(initial?.defaultCurrency ?? '');
      setDescription(initial?.description ?? '');
    }
  }, [open, initial]);

  const trimmed = name.trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{initial ? 'Редактировать заказчика' : 'Новый заказчик'}</DialogTitle>
          <DialogDescription>Справочник заказчиков виден всем кураторам.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!trimmed) return;
            onSubmit({
              name: trimmed,
              default_currency: currency.trim() || undefined,
              description: description.trim() || undefined,
            });
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="client-name">Название</Label>
            {/* biome-ignore lint/a11y/noAutofocus: dialog focuses its primary field */}
            <Input
              id="client-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="client-currency">Валюта по умолчанию</Label>
            <Input
              id="client-currency"
              maxLength={3}
              placeholder="USD"
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="client-description">Описание</Label>
            <Textarea
              id="client-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Отмена
            </Button>
            <Button type="submit" disabled={!trimmed || pending}>
              {pending ? <Loader2 className="size-4 animate-spin" /> : null} Сохранить
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
