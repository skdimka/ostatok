import { z } from 'zod';
import { kopecksSchema } from './budget.js';

export const templateInputSchema = z
  .object({
    categoryId: z.uuid(),
    articleId: z.uuid().nullable().default(null),
    amount: kopecksSchema.refine((v) => v > 0, 'Сумма должна быть больше нуля'),
    recurrence: z.enum(['period', 'month', 'day', 'year']),
    split: z.enum(['even', 'first', 'second', 'custom']).default('even'),
    /** Для «своё»: сколько в первый период месяца. */
    firstAmount: kopecksSchema.nullable().default(null),
    month: z.number().int().min(1).max(12).nullable().default(null),
  })
  .refine(
    (t) =>
      t.split !== 'custom' ||
      (t.firstAmount !== null && t.firstAmount >= 0 && t.firstAmount <= t.amount),
    { message: 'В первый период — от 0 до всей суммы', path: ['firstAmount'] },
  )
  .refine((t) => t.recurrence !== 'year' || t.month !== null, {
    message: 'Выбери месяц платежа',
    path: ['month'],
  });
export type TemplateInput = z.input<typeof templateInputSchema>;
export type TemplateData = z.output<typeof templateInputSchema>;

/** Сколько каждый шаблон даёт в план выбранного периода. */
export interface TemplateSharesResponse {
  items: { templateId: string; categoryId: string; articleId: string | null; share: number }[];
}

export interface TemplateDto {
  id: string;
  categoryId: string;
  articleId: string | null;
  amount: number;
  recurrence: 'period' | 'month' | 'day' | 'year';
  split: 'even' | 'first' | 'second' | 'custom';
  firstAmount: number | null;
  month: number | null;
  /** Сколько придётся на текущий период. */
  currentShare: number;
}
