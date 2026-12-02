import { z } from 'zod';
import { isoDateSchema, kopecksSchema } from './budget.js';

export const goalKindSchema = z.enum(['goal', 'jar', 'debt']);
export type GoalKind = z.infer<typeof goalKindSchema>;

const positive = kopecksSchema.refine((v) => v > 0, 'Сумма должна быть больше нуля');

export const goalInputSchema = z
  .object({
    kind: goalKindSchema,
    name: z.string().trim().min(1).max(60),
    icon: z.string().max(8).nullable().default(null),
    target: positive.nullable().default(null),
    deadline: isoDateSchema.nullable().default(null),
    /** Копится на счёте (подушка на накопительном). */
    accountId: z.uuid().nullable().default(null),
    /** Или строка плана, куда записываются взносы / платежи. */
    categoryId: z.uuid().nullable().default(null),
    articleId: z.uuid().nullable().default(null),
    /** Копилка: откуда «тратится» (ТО — Авто · Обслуживание). */
    spendCategoryId: z.uuid().nullable().default(null),
    spendArticleId: z.uuid().nullable().default(null),
  })
  .superRefine((g, ctx) => {
    if (g.kind !== 'debt' && !g.accountId && !g.categoryId)
      ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'Выбери, где копится' });
    if (g.kind === 'debt' && !g.categoryId)
      ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'Выбери строку платежей' });
    if (g.kind === 'debt' && !g.target)
      ctx.addIssue({ code: 'custom', path: ['target'], message: 'Сколько осталось вернуть?' });
    if (g.articleId && !g.categoryId)
      ctx.addIssue({ code: 'custom', path: ['articleId'], message: 'Статья без категории' });
    if (g.spendArticleId && !g.spendCategoryId)
      ctx.addIssue({ code: 'custom', path: ['spendArticleId'], message: 'Статья без категории' });
  });
export type GoalInput = z.input<typeof goalInputSchema>;
export type GoalData = z.output<typeof goalInputSchema>;

export interface GoalDto {
  id: string;
  kind: GoalKind;
  name: string;
  icon: string | null;
  target: number | null;
  deadline: string | null;
  accountId: string | null;
  categoryId: string | null;
  articleId: string | null;
  spendCategoryId: string | null;
  spendArticleId: string | null;
  /** Цель — накоплено; копилка — отложено; долг — выплачено. */
  saved: number;
  /** Копилка: потрачено из неё. */
  spent: number;
  /** Долг: осталось вернуть. Цель: осталось накопить. */
  left: number | null;
  /** Сколько периодов до срока (включая текущий). */
  periodsLeft: number | null;
  /** Сколько откладывать за период, чтобы успеть к сроку. */
  perPeriod: number | null;
  /** План текущего периода по строке: сколько запланировано и сколько уже внесено. */
  thisPeriod: { plan: number; fact: number } | null;
}
