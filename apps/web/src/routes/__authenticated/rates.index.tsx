import { createFileRoute, redirect } from '@tanstack/react-router';

/** `/rates` → redirect to the current month's «Параметры расчёта». */
function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export const Route = createFileRoute('/__authenticated/rates/')({
  beforeLoad: () => {
    throw redirect({ to: '/rates/$month', params: { month: currentMonth() } });
  },
});
