import { Skeleton } from '@/components/ui/skeleton';

const ROWS = ['s1', 's2', 's3', 's4', 's5', 's6'];

/** Generic loading state for a data table: a header bar + several row skeletons. */
export function DataTableSkeleton() {
  return (
    <div className="space-y-2">
      {ROWS.map((id) => (
        <Skeleton key={id} className="h-10 w-full" />
      ))}
    </div>
  );
}
