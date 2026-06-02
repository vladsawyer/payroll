import type { ReimbCategory } from '@payrollinc/shared';

/**
 * Category ru label map (F-24). Co-located so the form and the tables share one
 * source of truth. `other` rows render «Другое — {other_text}» at the call site.
 */
export const CATEGORY_LABELS: Record<ReimbCategory, string> = {
  flight: 'Авиабилеты',
  hotel: 'Отель',
  food: 'Питание',
  fuel: 'Топливо',
  equipment: 'Оборудование',
  representation: 'Представительские',
  other: 'Другое',
};

export const CATEGORY_ORDER: ReimbCategory[] = [
  'flight',
  'hotel',
  'food',
  'fuel',
  'equipment',
  'representation',
  'other',
];

/** Display label: «Другое — {other_text}» for `other`, otherwise the plain label. */
export function categoryLabel(category: ReimbCategory, otherText?: string | null): string {
  if (category === 'other' && otherText) {
    return `${CATEGORY_LABELS.other} — ${otherText}`;
  }
  return CATEGORY_LABELS[category];
}
