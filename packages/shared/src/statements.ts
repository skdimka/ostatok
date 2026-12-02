import { z } from 'zod';
import { isoDateSchema, kopecksSchema } from './budget.js';

export interface StatementPreview {
  /** Последний день, за который в учёте есть операции (не из сверки и не «Не разобрано»). */
  lastEntryDate: string | null;
  files: {
    name: string;
    format: 'tbank' | 'generic' | 'pdf';
    lines: number;
    skipped: number;
    /** Номер договора из шапки (если банк его пишет). */
    contract: string | null;
    /** Счёт, к которому отнесли файл: по договору или выбранный. */
    accountId: string;
    /** Счёт узнан по номеру договора — спрашивать не нужно. */
    recognized: boolean;
  }[];
  lines: {
    file: number;
    date: string;
    amount: number;
    description: string;
    accountId: string;
    /**
     * exists — уже есть в учёте (или вторая половина перевода из другой выписки);
     * rule — разложили по правилу; transfer — перевод между своими счетами;
     * unknown — спросить.
     */
    status: 'exists' | 'rule' | 'transfer' | 'unknown';
    categoryId: string | null;
    articleId: string | null;
    /** Для перевода: второй свой счёт. */
    transferAccountId: string | null;
    /** Номер договора получателя/отправителя, если указан в описании. */
    counterRef: string | null;
    /** Ключ группы «один получатель» — отвечаем на группу целиком. */
    group: string;
  }[];
}

export const applyStatementSchema = z.object({
  lines: z
    .array(
      z
        .object({
          date: isoDateSchema,
          amount: kopecksSchema.refine((v) => v !== 0),
          accountId: z.uuid(),
          comment: z.string().max(200).nullable().default(null),
          categoryId: z.uuid().nullable().default(null),
          articleId: z.uuid().nullable().default(null),
          incomeTypeId: z.uuid().nullable().default(null),
          /** Перевод между своими счетами: второй счёт. */
          transferAccountId: z.uuid().nullable().default(null),
          /** Запомнить описание → категорию. */
          remember: z.boolean().default(false),
          /** «Разберу позже»: записать в «Не разобрано». */
          unsorted: z.boolean().default(false),
        })
        .refine(
          (l) =>
            l.unsorted || l.transferAccountId
              ? l.transferAccountId !== l.accountId
              : l.amount < 0
                ? Boolean(l.categoryId)
                : Boolean(l.incomeTypeId),
          { message: 'Выбери, куда отнести' },
        ),
    )
    .min(1)
    // Год по активной карте — несколько тысяч операций
    .max(10_000),
  /** Запомнить: договор → счёт (в следующий раз переводы узнаются сами). */
  bankRefs: z
    .array(z.object({ accountId: z.uuid(), ref: z.string().regex(/^\d{6,30}$/) }))
    .max(50)
    .default([]),
});
export type ApplyStatementInput = z.input<typeof applyStatementSchema>;
export type ApplyStatementData = z.output<typeof applyStatementSchema>;
