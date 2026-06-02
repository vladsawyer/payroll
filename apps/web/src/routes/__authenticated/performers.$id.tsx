import type { PerformerCreate } from '@payrollinc/shared';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { ContractsTab } from '@/components/performers/contracts-tab';
import { PerformerForm } from '@/components/performers/performer-form';
import { PerformerHistory } from '@/components/performers/performer-history';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCreatePerformer, usePerformer, useUpdatePerformer } from '@/lib/api/performers';

export const Route = createFileRoute('/__authenticated/performers/$id')({
  component: PerformerDetail,
});

function PerformerDetail() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';

  if (isNew) return <CreatePerformer />;
  return <EditPerformer id={id} onBack={() => navigate({ to: '/performers' })} />;
}

function CreatePerformer() {
  const navigate = useNavigate();
  const createMutation = useCreatePerformer();

  return (
    <div className="p-6 space-y-6">
      <Header title="Новый исполнитель" />
      <PerformerForm
        mode="create"
        pending={createMutation.isPending}
        onCancel={() => navigate({ to: '/performers' })}
        onSubmit={(payload: PerformerCreate) =>
          createMutation.mutate(payload, {
            onSuccess: (row) => navigate({ to: '/performers/$id', params: { id: row.id } }),
          })
        }
      />
    </div>
  );
}

function EditPerformer({ id, onBack }: { id: string; onBack: () => void }) {
  const performerQuery = usePerformer(id);
  const updateMutation = useUpdatePerformer();

  if (performerQuery.isLoading) {
    return (
      <div className="p-6 space-y-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (performerQuery.isError || !performerQuery.data) {
    return (
      <div className="p-6 space-y-4">
        <Alert variant="destructive">
          <AlertDescription>Исполнитель не найден.</AlertDescription>
        </Alert>
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 mr-2" /> К списку
        </Button>
      </div>
    );
  }

  const performer = performerQuery.data;
  const title = performer.fullName || performer.usFullName || 'Исполнитель';

  return (
    <div className="p-6 space-y-6">
      <Header title={title} />
      <Tabs defaultValue="pii">
        <TabsList>
          <TabsTrigger value="pii">ПДн (РФ + США)</TabsTrigger>
          <TabsTrigger value="history">История</TabsTrigger>
          <TabsTrigger value="contracts">Договоры</TabsTrigger>
        </TabsList>
        <TabsContent value="pii" className="pt-4">
          <PerformerForm
            mode="edit"
            performer={performer}
            pending={updateMutation.isPending}
            onCancel={onBack}
            onSubmit={(payload) =>
              updateMutation.mutate({
                id,
                data: { ...payload, version: performer.version },
              })
            }
          />
        </TabsContent>
        <TabsContent value="history" className="pt-4">
          <PerformerHistory performerId={id} />
        </TabsContent>
        <TabsContent value="contracts" className="pt-4">
          <ContractsTab performerId={id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Header({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-3">
      <Button variant="ghost" size="icon" asChild>
        <Link to="/performers">
          <ArrowLeft className="h-4 w-4" />
        </Link>
      </Button>
      <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
    </div>
  );
}
