import { z } from 'zod';
import { isoDateSchema, kopecksSchema } from './budget.js';

/**
 * Нормализованный документ импорта. Ссылки — по именам, сервер сам заводит
 * категории, статьи и типы доходов. Из любого источника (Google Таблица, CSV)
 * сначала собирается этот документ, потом он применяется одним запросом.
 */
const name = z.string().trim().min(1).max(80);
const positive = kopecksSchema.refine((v) => v > 0, 'Сумма должна быть больше нуля');

export const importDocSchema = z.object({
  categories: z
    .array(
      z.object({
        name,
        icon: z.string().max(8).nullable().default(null),
        carryOver: z.boolean().default(false),
        articles: z.array(name).max(100),
      }),
    )
    .min(1)
    .max(100),
  incomeTypes: z
    .array(z.object({ name, guaranteed: z.boolean(), earning: z.boolean().default(true) }))
    .min(1)
    .max(30),
  /** План периода; date — любой день внутри периода (обычно его начало). */
  plans: z
    .array(
      z.object({
        date: isoDateSchema,
        expenses: z.array(z.object({ category: name, article: name.nullable(), amount: positive })),
        incomes: z.array(z.object({ incomeType: name, amount: positive })),
      }),
    )
    .max(500),
  /** Расход: amount < 0 и category. Доход: amount > 0 и incomeType. */
  transactions: z
    .array(
      z.object({
        date: isoDateSchema,
        amount: kopecksSchema.refine((v) => v !== 0, 'Сумма не может быть нулём'),
        category: name.nullable().default(null),
        article: name.nullable().default(null),
        incomeType: name.nullable().default(null),
        comment: z.string().max(200).nullable().default(null),
      }),
    )
    .max(20_000),
});
export type ImportDoc = z.output<typeof importDocSchema>;
export type ImportDocInput = z.input<typeof importDocSchema>;

export interface ImportPreview {
  doc: ImportDocInput;
  stats: {
    categories: number;
    articles: number;
    expenses: number;
    expensesSum: number;
    incomes: number;
    incomesSum: number;
    plans: number;
    from: string | null;
    to: string | null;
  };
  warnings: string[];
}

export interface ImportResult {
  transactions: number;
  plans: number;
  categories: number;
}
