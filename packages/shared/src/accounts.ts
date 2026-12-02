import { z } from 'zod';
import { isoDateSchema, kopecksSchema, type PeriodDto } from './budget.js';

// ─── Счета ─────────────────────────────────────────────────────────────────

export const accountTypeSchema = z.enum(['card', 'cash', 'savings', 'credit']);
export type AccountType = z.infer<typeof accountTypeSchema>;

export interface AccountDto {
  id: string;
  name: string;
  type: AccountType;
  includeInRemainder: boolean;
  archived: boolean;
  /** Текущий баланс: стартовый + операции. */
  balance: number;
  lastReconciledAt: string | null;
}

export const createAccountSchema = z.object({
  name: z.string().trim().min(1).max(40),
  type: accountTypeSchema,
  /** Сколько на счёте сейчас. */
  balance: kopecksSchema,
  /** По умолчанию: накопительный — нет, остальные — да. */
  includeInRemainder: z.boolean().optional(),
});
export type CreateAccountInput = z.input<typeof createAccountSchema>;

export const updateAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    type: accountTypeSchema,
    includeInRemainder: z.boolean(),
    archived: z.boolean(),
  })
  .partial();
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

// ─── Переводы между своими счетами ─────────────────────────────────────────

export const transferInputSchema = z
  .object({
    fromAccountId: z.uuid(),
    toAccountId: z.uuid(),
    amount: kopecksSchema.refine((v) => v > 0, 'Сумма должна быть больше нуля'),
    date: isoDateSchema,
    comment: z.string().trim().max(200).nullable().default(null),
  })
  .refine((t) => t.fromAccountId !== t.toAccountId, {
    message: 'Счета должны быть разными',
    path: ['toAccountId'],
  });
export type TransferInput = z.input<typeof transferInputSchema>;
export type TransferData = z.output<typeof transferInputSchema>;

// ─── Сверка ────────────────────────────────────────────────────────────────

export const reconcileSchema = z
  .object({
    method: z.enum(['manual', 'operations', 'statement', 'skip']),
    /** Баланс в банке — для method = manual. */
    actual: kopecksSchema.optional(),
    /** Период, который закрываем: корректировка ляжет в его последний день. */
    periodKey: isoDateSchema.optional(),
    /** Чем закрыть разницу. Нет — «разберусь позже». */
    adjustment: z
      .object({
        categoryId: z.uuid().optional(),
        articleId: z.uuid().nullable().optional(),
        incomeTypeId: z.uuid().optional(),
      })
      .optional(),
    /**
     * Разницу списать в стартовый баланс счёта: операции и план не меняются.
     * Для случаев «посчитано дважды» / «забыли внести до старта».
     */
    fixStart: z.boolean().optional(),
  })
  .refine((r) => r.method !== 'manual' || r.actual !== undefined, {
    message: 'Введи баланс',
    path: ['actual'],
  });
export type ReconcileInput = z.input<typeof reconcileSchema>;
export type ReconcileData = z.output<typeof reconcileSchema>;

export interface ReconcileResult {
  expected: number;
  actual: number | null;
  diff: number;
  adjustmentTransactionId: string | null;
}

// ─── Закрытие периода ──────────────────────────────────────────────────────

export interface ClosePreview {
  period: PeriodDto;
  nextKey: string | null;
  closed: { closedAt: string; saved: number; carried: number } | null;
  income: number;
  expense: number;
  /** «Деньги сейчас» по счетам, учитываемым в остатке. */
  money: number;
  accounts: AccountDto[];
  /** Неоплаченное по плану; carryOver — переносить по умолчанию. */
  unpaid: {
    categoryId: string;
    articleId: string | null;
    name: string;
    icon: string | null;
    amount: number;
    carryOver: boolean;
  }[];
}

export const closePeriodSchema = z.object({
  carry: z
    .array(z.object({ categoryId: z.uuid(), articleId: z.uuid().nullable().default(null) }))
    .max(500),
  /** Отложить свободное в подушку: перевод на накопительный счёт. */
  save: z
    .object({
      fromAccountId: z.uuid(),
      toAccountId: z.uuid(),
      amount: kopecksSchema.refine((v) => v > 0, 'Сумма должна быть больше нуля'),
    })
    .optional(),
});
export type ClosePeriodInput = z.input<typeof closePeriodSchema>;
export type ClosePeriodData = z.output<typeof closePeriodSchema>;
