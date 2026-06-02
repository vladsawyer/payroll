import { createFileRoute, Outlet } from '@tanstack/react-router';

/**
 * Layout for `/clients/$clientId`. Renders an `<Outlet/>` so file-based child
 * routes mount: the index (`clients.$clientId.index.tsx`, the client card) and
 * `clients.$clientId.timesheet.tsx` (the hours grid). Without this the card
 * component sat directly on the parent route and the timesheet child never
 * mounted (dogfood R2 — payroll-2nv).
 */
export const Route = createFileRoute('/__authenticated/clients/$clientId')({
  component: Outlet,
});
