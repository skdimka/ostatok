import { z } from 'zod';
import { isoDateSchema, kopecksSchema, type PeriodDto } from './budget.js';

// ─── Справочники бюджета ───────────────────────────────────────────────────

export interface CatalogResponse {
  categories: {
    id: string;
    name: string;
    icon: string | null;
    payOrder: number;
    carryOver: boolean;
    articles: { id: string; name: string }[];
  }[];
  /** earning = false — временные деньги (рассрочка, займ), не заработок. */
  incomeTypes: { id: string; name: string; guaranteed: boolean; earning: boolean }[];
  accounts: { id: string; name: string; type: string; includeInRemainder: boolean }[];
}

// ─── План периода ──────────────────────────────────────────────────────────

const amount = kopecksSchema.refine((v) => v >= 0, 'Сумма не может быть отрицательной');

export const putPlanSchema = z
  .object({
    expenses: z
      .array(
        z.object({
          categoryId: z.uuid(),
          articleId: z.uuid().nullable().default(null),
          amount,
        }),
      )
      .max(500),
    incomes: z.array(z.object({ incomeTypeId: z.uuid(), amount })).max(50),
  })
  .refine(
    (p) =>
      new Set(p.expenses.map((e) => `${e.categoryId}/${e.articleId}`)).size === p.expenses.length,
    { message: 'Строки плана повторяются', path: ['expenses'] },
  )
  .refine((p) => new Set(p.incomes.map((i) => i.incomeTypeId)).size === p.incomes.length, {
    message: 'Доходы повторяются',
    path: ['incomes'],
  });
export type PutPlanInput = z.input<typeof putPlanSchema>;
export type PutPlanData = z.output<typeof putPlanSchema>;

export interface PlanResponse {
  period: PeriodDto;
  /** Ключ предыдущего периода — для «скопировать с прошлого». */
  previousKey: string | null;
  expenses: { categoryId: string; articleId: string | null; amount: number; carriedOver: number }[];
  incomes: { incomeTypeId: string; amount: number }[];
}

// ─── Операции ──────────────────────────────────────────────────────────────

/** Расход: amount < 0 и categoryId. Доход: amount > 0 и incomeTypeId. */
export const transactionInputSchema = z
  .object({
    accountId: z.uuid().optional(),
    date: isoDateSchema,
    amount: kopecksSchema.refine((v) => v !== 0, 'Сумма не может быть нулём'),
    categoryId: z.uuid().nullable().default(null),
    articleId: z.uuid().nullable().default(null),
    incomeTypeId: z.uuid().nullable().default(null),
    comment: z.string().trim().max(200).nullable().default(null),
  })
  .superRefine((t, ctx) => {
    if (t.amount < 0) {
      if (!t.categoryId)
        ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'Выбери категорию' });
      if (t.incomeTypeId)
        ctx.addIssue({
          code: 'custom',
          path: ['incomeTypeId'],
          message: 'У расхода нет типа дохода',
        });
    } else {
      if (!t.incomeTypeId)
        ctx.addIssue({ code: 'custom', path: ['incomeTypeId'], message: 'Выбери тип дохода' });
      if (t.categoryId || t.articleId)
        ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'У дохода нет категории' });
    }
    if (t.articleId && !t.categoryId)
      ctx.addIssue({ code: 'custom', path: ['articleId'], message: 'Статья без категории' });
  });
export type TransactionInput = z.input<typeof transactionInputSchema>;
export type TransactionData = z.output<typeof transactionInputSchema>;

export const transactionQuerySchema = z.object({ from: isoDateSchema, to: isoDateSchema });

export interface TransactionDto {
  id: string;
  accountId: string;
  date: string;
  amount: number;
  categoryId: string | null;
  articleId: string | null;
  incomeTypeId: string | null;
  comment: string | null;
  /** Половина перевода между своими счетами. */
  transferId: string | null;
  source: string;
  authorId: string;
  updatedAt: string;
}

/** Прошлые периоды, из которых можно скопировать план. */
export interface CopySourcesResponse {
  periods: { key: string; start: string; end: string; expenses: number; incomes: number }[];
  /** Тот же день зарплаты, что и у этого периода (или самый свежий). */
  recommended: string | null;
  previousKey: string | null;
}

/** План, составленный по фактам похожих прошлых периодов. */
export interface PlanSuggestion {
  basedOn: { key: string; start: string; end: string }[];
  /** Нашлись периоды с тем же днём зарплаты (иначе — просто последние). */
  sameDay: boolean;
  expenses: { categoryId: string; articleId: string | null; amount: number }[];
  incomes: { incomeTypeId: string; amount: number }[];
}

// ─── Сводка периода ────────────────────────────────────────────────────────

export interface SummaryResponse {
  today: string;
  period: PeriodDto;
  isCurrent: boolean;
  previousKey: string | null;
  nextKey: string | null;
  /** Этот период закрыт. */
  closed: boolean;
  /** Прошлый период с данными ещё не закрыт — пора подвести итоги. */
  previousNeedsClose: boolean;
  /** Серия: сколько дней подряд (до сегодня или вчера) что-то записывали. */
  streak: number;
  totals: {
    money: number;
    plannedExpenses: number;
    spent: number;
    toPay: number;
    overspend: number;
    remainder: number;
    expectedIncome: number;
    remainderWithExpected: number;
    variableIncomeLeft: number;
    remainderIfAllMet: number;
  };
  /** Строки в порядке оплаты. Траты без плана — строки с plan = 0. */
  expenses: {
    categoryId: string;
    articleId: string | null;
    name: string;
    icon: string | null;
    plan: number;
    fact: number;
    carriedOver: number;
  }[];
  incomes: {
    incomeTypeId: string;
    name: string;
    guaranteed: boolean;
    earning: boolean;
    plan: number;
    fact: number;
  }[];
}
