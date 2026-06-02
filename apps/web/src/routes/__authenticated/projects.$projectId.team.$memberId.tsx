import type { EventType, SystemAccess } from '@payrollinc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import {
  BookOpen,
  Bot,
  Briefcase,
  KeyRound,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Plus,
  SearchX,
  TrendingUp,
  Video,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { DateField } from '@/components/date-field';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api';
import {
  type Access,
  accessKeys,
  grantAccess,
  listAccess,
  revokeAccess,
  SYSTEMS,
} from '@/lib/api/access';
import {
  createNote,
  deleteNote,
  type Event,
  eventKeys,
  listEvents,
  listNotes,
  type Note,
  noteKeys,
} from '@/lib/api/notes-events';
import {
  type ChangeRateBody,
  changeMemberRate,
  getMemberCard,
  type MemberCard,
  memberKeys,
  offboardMember,
} from '@/lib/api/team';
import { EVENT_META, FALLBACK_EVENT_ICON } from '@/lib/event-meta';
import { formatDate, formatRate, formatRateType } from '@/lib/format';

export const Route = createFileRoute('/__authenticated/projects/$projectId/team/$memberId')({
  component: MemberCardPage,
});

const SYSTEM_ICONS: Record<SystemAccess, typeof Briefcase> = {
  Jira: Briefcase,
  Claude: Bot,
  Confluence: BookOpen,
  Zoom: Video,
};

function MemberCardPage() {
  const { projectId, memberId } = Route.useParams();
  const query = useQuery({
    queryKey: memberKeys.detail(memberId),
    queryFn: () => getMemberCard(projectId, memberId),
  });

  if (query.isLoading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <EmptyState icon={SearchX} title="Участник не найден" />
        <Button variant="outline" asChild>
          <Link to="/projects/$projectId" params={{ projectId }}>
            К проекту
          </Link>
        </Button>
      </div>
    );
  }

  const member = query.data;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink asChild>
              <Link to="/projects/$projectId" params={{ projectId }}>
                Проект
              </Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{member.devName}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <MemberHeader projectId={projectId} member={member} />

      <Tabs defaultValue="info">
        <TabsList className="grid grid-cols-4 w-full max-w-2xl">
          <TabsTrigger value="info">Информация</TabsTrigger>
          <TabsTrigger value="onboarding">Онбординг</TabsTrigger>
          <TabsTrigger value="one_on_one">1:1</TabsTrigger>
          <TabsTrigger value="events">События</TabsTrigger>
        </TabsList>

        <TabsContent value="info">
          <MemberInfoTab member={member} />
        </TabsContent>
        <TabsContent value="onboarding">
          <OnboardingTab projectId={projectId} memberId={memberId} />
        </TabsContent>
        <TabsContent value="one_on_one">
          <OneOnOneTab projectId={projectId} memberId={memberId} />
        </TabsContent>
        <TabsContent value="events">
          <EventsTab projectId={projectId} memberId={memberId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* ---- Identity header + rate-change/offboard (payroll-dfn) --------------- */
function MemberHeader({ projectId, member }: { projectId: string; member: MemberCard }) {
  const qc = useQueryClient();
  const [rateOpen, setRateOpen] = useState(false);
  const [offboardOpen, setOffboardOpen] = useState(false);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: memberKeys.detail(member.id) });
    qc.invalidateQueries({ queryKey: memberKeys.list(projectId) });
    qc.invalidateQueries({ queryKey: eventKeys.list(member.id) });
  };

  const offboardMut = useMutation({
    mutationFn: (endDate: string) => offboardMember(projectId, member.id, endDate),
    onSuccess: () => {
      toast.success('Участник завершён');
      invalidate();
      setOffboardOpen(false);
    },
    onError: () => toast.error('Не удалось завершить участие'),
  });

  const [endDate, setEndDate] = useState('');

  return (
    <Card>
      <CardContent className="flex items-center justify-between pt-6">
        <div className="flex items-center gap-3">
          <Avatar>
            <AvatarFallback>{member.devName.charAt(0).toUpperCase()}</AvatarFallback>
          </Avatar>
          <div>
            <h1 className="text-xl font-bold tracking-tight">{member.devName}</h1>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              {member.clientRoleName ? (
                <Badge variant="secondary">{member.clientRoleName}</Badge>
              ) : null}
              {member.active ? <Badge>Активен</Badge> : <Badge variant="outline">Завершён</Badge>}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => setRateOpen(true)}>
            <TrendingUp className="size-4" /> Сменить ставку
          </Button>
          {member.active ? (
            <Button variant="outline" onClick={() => setOffboardOpen(true)}>
              Офбординг
            </Button>
          ) : null}
        </div>
      </CardContent>

      <ChangeRateDialog
        open={rateOpen}
        onOpenChange={setRateOpen}
        projectId={projectId}
        member={member}
        onDone={invalidate}
      />

      <AlertDialog open={offboardOpen} onOpenChange={setOffboardOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Завершить участие в проекте?</AlertDialogTitle>
            <AlertDialogDescription>Участник останется в истории.</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label>Дата окончания</Label>
            <DateField value={endDate || undefined} onChange={setEndDate} />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (endDate) offboardMut.mutate(endDate);
              }}
            >
              Завершить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function ChangeRateDialog({
  open,
  onOpenChange,
  projectId,
  member,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
  member: MemberCard;
  onDone: () => void;
}) {
  const [rate, setRate] = useState('');
  const [rateType, setRateType] = useState<ChangeRateBody['rate_type']>(member.rateType);
  const [currency, setCurrency] = useState(member.rateCurrency);
  const [effectiveFrom, setEffectiveFrom] = useState('');

  useEffect(() => {
    if (open) {
      setRate('');
      setRateType(member.rateType);
      setCurrency(member.rateCurrency);
      setEffectiveFrom('');
    }
  }, [open, member]);

  const mut = useMutation({
    mutationFn: (body: ChangeRateBody) => changeMemberRate(projectId, member.id, body),
    onSuccess: () => {
      toast.success('Ставка изменена');
      onDone();
      onOpenChange(false);
    },
    onError: () => toast.error('Не удалось изменить ставку'),
  });

  const valid = /^\d+(\.\d{1,4})?$/.test(rate) && /^[A-Za-z]{3}$/.test(currency) && effectiveFrom;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Смена ставки</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Текущая ставка: {formatRate(member.rate, member.rateCurrency)} (
          {formatRateType(member.rateType)}). Предыдущая ставка будет закрыта днём ранее.
        </p>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            mut.mutate({
              rate,
              rate_type: rateType,
              rate_currency: currency.toUpperCase(),
              effective_from: effectiveFrom,
            });
          }}
        >
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-2">
              <Label htmlFor="cr-rate">Новая ставка</Label>
              <Input
                id="cr-rate"
                inputMode="decimal"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Тип</Label>
              <Select
                value={rateType}
                onValueChange={(v) => setRateType(v as ChangeRateBody['rate_type'])}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">в день</SelectItem>
                  <SelectItem value="hourly">в час</SelectItem>
                  <SelectItem value="monthly">в месяц</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="cr-cur">Валюта</Label>
              <Input
                id="cr-cur"
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Действует с</Label>
            <DateField value={effectiveFrom || undefined} onChange={setEffectiveFrom} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Отмена
            </Button>
            <Button type="submit" disabled={!valid || mut.isPending}>
              {mut.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Сохранить
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---- «Информация» tab (payroll-dfn) ------------------------------------- */
function MemberInfoTab({ member }: { member: MemberCard }) {
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-6">
          <dl className="grid grid-cols-[180px_1fr] gap-y-2 text-sm">
            <dt className="text-muted-foreground">Разработчик</dt>
            <dd>{member.devName}</dd>
            <dt className="text-muted-foreground">Исполнитель</dt>
            <dd>{member.performerName ?? '—'}</dd>
            <dt className="text-muted-foreground">Роль заказчика</dt>
            <dd>{member.clientRoleName ?? '—'}</dd>
            <dt className="text-muted-foreground font-medium">Куратор-владелец</dt>
            <dd className="font-medium">{member.curatorUserId}</dd>
            <dt className="text-muted-foreground">Дата начала</dt>
            <dd>{formatDate(member.startDate)}</dd>
            <dt className="text-muted-foreground">Дата окончания</dt>
            <dd>{formatDate(member.endDate)}</dd>
            <dt className="text-muted-foreground">Статус</dt>
            <dd>{member.active ? 'Активен' : 'Завершён'}</dd>
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <p className="text-sm text-muted-foreground">Текущая ставка</p>
          <p className="text-xl font-semibold tabular-nums">
            {formatRate(member.rate, member.rateCurrency)}{' '}
            <span className="text-sm font-normal text-muted-foreground">
              {formatRateType(member.rateType)}
            </span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            действует с {formatDate(member.rateEffectiveFrom)} · ставка на середину месяца
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

/* ---- «Онбординг» tab (payroll-i9j) -------------------------------------- */
function OnboardingTab({ projectId, memberId }: { projectId: string; memberId: string }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: accessKeys.list(memberId),
    queryFn: () => listAccess(projectId, memberId),
  });
  const [grantSystem, setGrantSystem] = useState<SystemAccess | null>(null);
  const [grantDate, setGrantDate] = useState('');
  const [grantError, setGrantError] = useState<string | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: accessKeys.list(memberId) });
    qc.invalidateQueries({ queryKey: eventKeys.list(memberId) });
  };

  const grantMut = useMutation({
    mutationFn: (vars: { system: SystemAccess; date?: string }) =>
      grantAccess(projectId, memberId, { system: vars.system, granted_date: vars.date }),
    onSuccess: () => {
      toast.success('Доступ выдан');
      invalidate();
      setGrantSystem(null);
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError && err.status === 422) setGrantError(err.message);
      else toast.error('Не удалось выдать доступ');
      invalidate();
    },
  });

  const revokeMut = useMutation({
    mutationFn: (accessId: string) => revokeAccess(projectId, memberId, accessId, {}),
    onSuccess: () => {
      toast.success('Доступ отозван');
      invalidate();
    },
    onError: () => toast.error('Не удалось отозвать доступ'),
  });

  const rows = query.data?.access ?? [];
  const current = (system: SystemAccess): Access | undefined =>
    rows.find((a) => a.system === system && a.revokedDate === null) ??
    rows
      .filter((a) => a.system === system)
      .sort((a, b) => (a.grantedDate < b.grantedDate ? 1 : -1))[0];

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">Системные доступы</h3>
        <p className="text-sm text-muted-foreground">
          Доступ выдаётся по фиксированному списку систем.
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Система</TableHead>
              <TableHead>Статус</TableHead>
              <TableHead>Дата выдачи</TableHead>
              <TableHead>Дата отзыва</TableHead>
              <TableHead className="w-32" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {SYSTEMS.map((system) => {
              const row = current(system);
              const Icon = SYSTEM_ICONS[system];
              const active = row?.revokedDate === null && row !== undefined;
              return (
                <TableRow key={system}>
                  <TableCell className="font-medium">
                    <span className="flex items-center gap-2">
                      <Icon className="size-4" /> {system}
                    </span>
                  </TableCell>
                  <TableCell>
                    {active ? (
                      <Badge>Выдан</Badge>
                    ) : row ? (
                      <Badge variant="outline">Отозван</Badge>
                    ) : (
                      <Badge variant="secondary">Нет доступа</Badge>
                    )}
                  </TableCell>
                  <TableCell>{formatDate(row?.grantedDate)}</TableCell>
                  <TableCell>{formatDate(row?.revokedDate)}</TableCell>
                  <TableCell>
                    {active && row ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={revokeMut.isPending}
                        onClick={() => revokeMut.mutate(row.id)}
                      >
                        Отозвать
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        onClick={() => {
                          setGrantError(null);
                          setGrantDate('');
                          setGrantSystem(system);
                        }}
                      >
                        Выдать доступ
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <Dialog open={grantSystem !== null} onOpenChange={(v) => !v && setGrantSystem(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Выдать доступ: {grantSystem}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Дата выдачи</Label>
            <DateField value={grantDate || undefined} onChange={setGrantDate} />
            {grantError ? <p className="text-sm text-destructive">{grantError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGrantSystem(null)}>
              Отмена
            </Button>
            <Button
              disabled={grantMut.isPending}
              onClick={() =>
                grantSystem &&
                grantMut.mutate({ system: grantSystem, date: grantDate || undefined })
              }
            >
              {grantMut.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Выдать
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---- «1:1» tab (payroll-w55) -------------------------------------------- */
function OneOnOneTab({ projectId, memberId }: { projectId: string; memberId: string }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: noteKeys.list(memberId),
    queryFn: () => listNotes(projectId, memberId),
  });
  const [addOpen, setAddOpen] = useState(false);
  const [date, setDate] = useState('');
  const [text, setText] = useState('');
  const [deleteNoteRow, setDeleteNoteRow] = useState<Note | null>(null);

  const createMut = useMutation({
    mutationFn: (body: { date: string; text: string }) => createNote(projectId, memberId, body),
    onSuccess: () => {
      toast.success('Заметка добавлена');
      qc.invalidateQueries({ queryKey: noteKeys.list(memberId) });
      qc.invalidateQueries({ queryKey: eventKeys.list(memberId) });
      setAddOpen(false);
    },
    onError: () => toast.error('Не удалось добавить заметку'),
  });

  const deleteMut = useMutation({
    mutationFn: (noteId: string) => deleteNote(projectId, memberId, noteId),
    onSuccess: () => {
      toast.success('Заметка удалена');
      qc.invalidateQueries({ queryKey: noteKeys.list(memberId) });
      setDeleteNoteRow(null);
    },
    onError: () => toast.error('Не удалось удалить заметку'),
  });

  useEffect(() => {
    if (addOpen) {
      setDate('');
      setText('');
    }
  }, [addOpen]);

  const notes = query.data?.notes ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Заметки 1:1</h3>
        <Button size="sm" onClick={() => setAddOpen(true)}>
          <Plus className="size-4" /> Добавить заметку
        </Button>
      </div>

      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : notes.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title="Пока нет заметок"
          description="Зафиксируйте итоги встречи 1:1."
          action={
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="size-4" /> Добавить заметку
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {notes.map((n) => (
            <Card key={n.id}>
              <CardContent className="pt-6">
                <div className="flex items-start justify-between">
                  <p className="font-medium">{formatDate(n.date)}</p>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="size-8">
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        className="text-destructive"
                        onClick={() => setDeleteNoteRow(n)}
                      >
                        Удалить
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm">{n.text}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Новая заметка</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (date && text.trim()) createMut.mutate({ date, text: text.trim() });
            }}
          >
            <div className="space-y-2">
              <Label>Дата</Label>
              <DateField value={date || undefined} onChange={setDate} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="note-text">Текст</Label>
              <Textarea
                id="note-text"
                className="min-h-32"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Отмена
              </Button>
              <Button type="submit" disabled={!date || !text.trim() || createMut.isPending}>
                {createMut.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Сохранить
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteNoteRow !== null} onOpenChange={(v) => !v && setDeleteNoteRow(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Удалить заметку от {formatDate(deleteNoteRow?.date)}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Запись в ленте событий останется — лента не меняется.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (deleteNoteRow) deleteMut.mutate(deleteNoteRow.id);
              }}
            >
              Удалить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ---- «События» tab (payroll-w55) — append-only timeline ----------------- */
const EVENT_FILTERS: Array<{ value: EventType | 'all'; label: string }> = [
  { value: 'all', label: 'Все события' },
  { value: 'onboard', label: 'Онбординг' },
  { value: 'offboard', label: 'Офбординг' },
  { value: 'rate_change', label: 'Смена ставки' },
  { value: 'note', label: 'Заметка' },
  { value: 'access', label: 'Доступ' },
];

function EventsTab({ projectId, memberId }: { projectId: string; memberId: string }) {
  const [filter, setFilter] = useState<EventType | 'all'>('all');
  const type = filter === 'all' ? '' : filter;
  const query = useQuery({
    queryKey: eventKeys.list(memberId, type),
    queryFn: () => listEvents(projectId, memberId, type),
  });

  const events = query.data?.events ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Лента событий</h3>
        <Select value={filter} onValueChange={(v) => setFilter(v as EventType | 'all')}>
          <SelectTrigger className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EVENT_FILTERS.map((f) => (
              <SelectItem key={f.value} value={f.value}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : events.length === 0 ? (
        <EmptyState icon={FALLBACK_EVENT_ICON} title="Событий пока нет" />
      ) : (
        <ol className="space-y-4 border-l pl-6">
          {events.map((e: Event) => {
            const meta = EVENT_META[e.eventType] ?? {
              label: e.eventType,
              icon: FALLBACK_EVENT_ICON,
            };
            const Icon = meta.icon;
            return (
              <li key={e.id} className="relative">
                <span className="absolute -left-[31px] flex size-5 items-center justify-center rounded-full bg-muted">
                  <Icon className="size-3" />
                </span>
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">{meta.label}</Badge>
                  <span className="font-medium">{formatDate(e.date)}</span>
                  <span className="text-xs text-muted-foreground">{e.createdBy ?? 'система'}</span>
                </div>
                {e.text ? (
                  <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{e.text}</p>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
