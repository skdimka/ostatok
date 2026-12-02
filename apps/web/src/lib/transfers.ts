import type { TransactionDto } from '@ostatok/shared';

export type TxView = TransactionDto & { toAccountId?: string };

/** Перевод приходит двумя строками — показываем одной: «Карта → Подушка». */
export function mergeTransfers(txs: readonly TransactionDto[]): TxView[] {
  const incoming = new Map(
    txs.filter((t) => t.transferId && t.amount > 0).map((t) => [t.transferId!, t.accountId]),
  );
  return txs
    .filter((t) => !(t.transferId && t.amount > 0))
    .map((t) => (t.transferId ? { ...t, toAccountId: incoming.get(t.transferId) } : t));
}
