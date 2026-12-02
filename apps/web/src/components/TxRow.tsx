import type { CatalogResponse } from '@ostatok/shared';
import { ddmm, formatRub, weekday } from '../lib/format';
import { SwipeRow } from './SwipeRow';
import type { TxView } from '../lib/transfers';

/** Строка операции: иконка категории, название, комментарий, сумма. Перевод — одной строкой. */
export function TxRow(props: {
  tx: TxView;
  catalog: CatalogResponse | undefined;
  onClick: () => void;
  /** Есть — строку можно смахнуть влево: «Изменить» / «Удалить». */
  onDelete?: () => void;
  showDate?: boolean;
}) {
  if (!props.onDelete) return <Row {...props} />;
  return (
    <SwipeRow onEdit={props.onClick} onDelete={props.onDelete}>
      {({ onClickCapture }) => <Row {...props} onClickCapture={onClickCapture} />}
    </SwipeRow>
  );
}

function Row({
  tx,
  catalog,
  onClick,
  onClickCapture,
  showDate = true,
}: {
  tx: TxView;
  catalog: CatalogResponse | undefined;
  onClick: () => void;
  onClickCapture?: (e: React.MouseEvent) => void;
  showDate?: boolean;
}) {
  const accountName = (id: string | undefined) =>
    catalog?.accounts.find((a) => a.id === id)?.name ?? 'счёт';
  const many = (catalog?.accounts.length ?? 0) > 1;
  const date = showDate ? `${ddmm(tx.date)}, ${weekday(tx.date)}` : null;

  if (tx.transferId) {
    const details = [
      date,
      `${accountName(tx.accountId)} → ${accountName(tx.toAccountId)}`,
      tx.comment,
    ].filter(Boolean);
    return (
      <button className="li" onClick={onClick} onClickCapture={onClickCapture}>
        <span className="ico">🔁</span>
        <span className="t">
          Перевод
          <small>{details.join(' · ')}</small>
        </span>
        <span className="v num muted">{formatRub(-tx.amount)}</span>
      </button>
    );
  }

  const cat = catalog?.categories.find((c) => c.id === tx.categoryId);
  const article = cat?.articles.find((a) => a.id === tx.articleId);
  const income = catalog?.incomeTypes.find((t) => t.id === tx.incomeTypeId);
  const title = cat
    ? article && article.name !== cat.name
      ? `${cat.name} · ${article.name}`
      : cat.name
    : (income?.name ?? 'Операция');
  const details = [
    date,
    many ? accountName(tx.accountId) : null,
    tx.source === 'reconciliation' ? 'сверка' : null,
    tx.comment && tx.source !== 'reconciliation' ? tx.comment : null,
  ].filter(Boolean);

  return (
    <button className="li" onClick={onClick} onClickCapture={onClickCapture}>
      <span className="ico">
        {tx.source === 'reconciliation' ? '⚖️' : (cat?.icon ?? (tx.amount > 0 ? '💰' : '•'))}
      </span>
      <span className="t">
        {title}
        {details.length > 0 && <small>{details.join(' · ')}</small>}
      </span>
      <span className={`v num ${tx.amount > 0 ? 'pos' : ''}`}>
        {tx.amount > 0 ? '+' : ''}
        {formatRub(tx.amount)}
      </span>
    </button>
  );
}
