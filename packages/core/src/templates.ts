import type { Period } from './periods.js';

export type Recurrence = 'period' | 'month' | 'day' | 'year';
/** Как делить месячную сумму, если в месяце две выплаты. */
export type MonthSplit = 'even' | 'first' | 'second' | 'custom';

export interface PlanTemplate {
  recurrence: Recurrence;
  /** Копейки: за период, за месяц, за день или за год. */
  amount: number;
  split?: MonthSplit;
  /** Для split = custom: сколько в первый период месяца, остальное — в последний. */
  firstAmount?: number | null;
  /** Для «в год»: в каком месяце (1–12) платёж. */
  month?: number | null;
}

/**
 * Сколько из шаблона приходится на период. Период «принадлежит» месяцу
 * своей номинальной даты (ключа): ЗП 10-го и 25-го — два периода месяца.
 * monthKeys — ключи всех периодов того же месяца по порядку.
 */
export function templateShare(
  t: PlanTemplate,
  period: Period,
  monthKeys: readonly string[],
): number {
  const idx = monthKeys.indexOf(period.key);
  const n = monthKeys.length;
  switch (t.recurrence) {
    case 'period':
      return t.amount;
    case 'day':
      return t.amount * period.days;
    case 'year': {
      const month = Number(period.key.slice(5, 7));
      return month === t.month && idx === 0 ? t.amount : 0;
    }
    case 'month': {
      if (n <= 1 || idx < 0) return t.amount;
      const split = t.split ?? 'even';
      if (split === 'first') return idx === 0 ? t.amount : 0;
      if (split === 'second') return idx === n - 1 ? t.amount : 0;
      if (split === 'custom') {
        const first = Math.min(Math.max(t.firstAmount ?? 0, 0), t.amount);
        return idx === 0 ? first : idx === n - 1 ? t.amount - first : 0;
      }
      // Поровну, копейки остатка — в первый период
      const base = Math.floor(t.amount / n);
      return idx === 0 ? t.amount - base * (n - 1) : base;
    }
  }
}
