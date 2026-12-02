import { z } from 'zod';
import { isoDateSchema } from './budget.js';

export const reportQuerySchema = z
  .object({
    from: isoDateSchema,
    to: isoDateSchema,
    /** По месяцам или по периодам зарплаты. */
    group: z.enum(['month', 'period']).default('month'),
  })
  .refine((q) => q.from <= q.to, { message: '«С» позже «по»', path: ['to'] })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 3 * 366 * 86_400_000, {
    message: 'Не больше трёх лет',
    path: ['to'],
  });
export type ReportQuery = z.input<typeof reportQuerySchema>;

export interface ReportResponse {
  from: string;
  to: string;
  group: 'month' | 'period';
  /** Столбцы отчёта: месяцы или периоды, обрезанные по диапазону. */
  buckets: {
    key: string;
    start: string;
    end: string;
    income: number;
    expense: number;
    /** Деньги на счетах в остатке на конец столбца; null — счёта ещё не было. */
    money: number | null;
  }[];
  totals: { income: number; expense: number; saved: number };
  /** По порядку оплаты; byBucket — расход в каждом столбце. */
  categories: {
    id: string;
    name: string;
    icon: string | null;
    total: number;
    plan: number;
    byBucket: number[];
    articles: { id: string | null; name: string; total: number; byBucket: number[] }[];
  }[];
  /** earning = false — не заработок (рассрочка, займ): в «Доход» не входит. */
  incomes: {
    id: string;
    name: string;
    earning: boolean;
    total: number;
    plan: number;
    byBucket: number[];
  }[];
}
