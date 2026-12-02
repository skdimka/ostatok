import { z } from 'zod';

/** Операции из выписок, на которые ещё не ответили: лежат в «Не разобрано». */
export interface UnsortedResponse {
  count: number;
  /** Сумма по модулю: сколько денег не попало в категории. */
  total: number;
  groups: {
    key: string;
    sign: 1 | -1;
    title: string;
    count: number;
    total: number;
    from: string;
    to: string;
    /** Номер договора получателя, если есть. */
    counterRef: string | null;
    /** Похоже на перевод (себе, по телефону, на договор) — предложить «мой счёт». */
    looksTransfer: boolean;
    /** Счёт, с которого операции (для «мой счёт» — исключить из выбора). */
    accountId: string;
    txIds: string[];
  }[];
}

export const resolveUnsortedSchema = z.object({
  txIds: z.array(z.uuid()).min(1).max(5000),
  action: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('category'),
      categoryId: z.uuid(),
      articleId: z.uuid().nullable().default(null),
      /** Запомнить бренд/описание → категорию. */
      remember: z.boolean().default(false),
    }),
    z.object({ kind: z.literal('income'), incomeTypeId: z.uuid() }),
    /** Это мой счёт: операции станут переводами между счетами. */
    z.object({ kind: z.literal('account'), accountId: z.uuid() }),
  ]),
});
export type ResolveUnsortedInput = z.input<typeof resolveUnsortedSchema>;
export type ResolveUnsortedData = z.output<typeof resolveUnsortedSchema>;
