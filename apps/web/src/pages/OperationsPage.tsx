import { useState } from 'react';
import { useCatalog, useSummary, useTransactions } from '../api/hooks';
import { PeriodBar, usePeriodParam } from '../components/PeriodBar';
import { useShell } from '../components/Shell';
import { TxRow } from '../components/TxRow';
import { ddmm, formatRub, weekday } from '../lib/format';
import { mergeTransfers, type TxView } from '../lib/transfers';

type Filter = 'all' | 'exp' | 'inc';

export function OperationsPage() {
  const { budgetId, openEntry, canEdit, deleteTx } = useShell();
  const [key, setKey] = usePeriodParam();
  const summary = useSummary(budgetId, key);
  const catalog = useCatalog(budgetId);
  const s = summary.data;
  const txs = useTransactions(budgetId, s?.period.start, s?.period.end);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const names = (tx: TxView) => {
    if (tx.transferId) return `перевод ${tx.comment ?? ''}`.toLowerCase();
    const c = catalog.data?.categories.find((x) => x.id === tx.categoryId);
    const a = c?.articles.find((x) => x.id === tx.articleId);
    const i = catalog.data?.incomeTypes.find((x) => x.id === tx.incomeTypeId);
    return [c?.name, a?.name, i?.name, tx.comment].filter(Boolean).join(' ').toLowerCase();
  };
  const needle = q.trim().toLowerCase();
  const list = mergeTransfers(txs.data ?? []).filter(
    (tx) =>
      (filter === 'all' ||
        (!tx.transferId && (filter === 'exp' ? tx.amount < 0 : tx.amount > 0))) &&
      (!needle || names(tx).includes(needle)),
  );

  const groups = new Map<string, TxView[]>();
  for (const tx of list) groups.set(tx.date, [...(groups.get(tx.date) ?? []), tx]);

  return (
    <>
      <div className="title">Операции</div>
      {s && <PeriodBar {...s} onChange={setKey} />}

      <div style={{ margin: '12px var(--gx) 0' }}>
        <input
          className="input"
          placeholder="🔍 Поиск: «ярче», «кафе»…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="chips" style={{ margin: '10px var(--gx) 0' }}>
        {(
          [
            ['all', 'Все'],
            ['exp', 'Расходы'],
            ['inc', 'Доходы'],
          ] as const
        ).map(([f, label]) => (
          <button
            key={f}
            className={`chip${filter === f ? ' on' : ''}`}
            onClick={() => setFilter(f)}
          >
            {label}
          </button>
        ))}
      </div>

      {txs.isPending ? (
        <div className="empty">🦔 Загружаю…</div>
      ) : groups.size === 0 ? (
        <div className="empty" style={{ marginTop: 20 }}>
          {txs.data?.length ? 'Ничего не нашлось' : 'В этом периоде операций нет'}
        </div>
      ) : (
        [...groups].map(([date, items]) => {
          const sum = items.reduce((a, t) => a + (t.transferId ? 0 : t.amount), 0);
          return (
            <section key={date} className="sec">
              <div className="sec-h">
                <span>
                  {ddmm(date)}, {weekday(date)}
                </span>
                <b className={`num ${sum > 0 ? 'pos' : ''}`}>
                  {sum > 0 ? '+' : ''}
                  {formatRub(sum)}
                </b>
              </div>
              <div className="list">
                {items.map((tx) => (
                  <TxRow
                    key={tx.id}
                    tx={tx}
                    catalog={catalog.data}
                    showDate={false}
                    onClick={() => openEntry({ mode: 'edit', tx })}
                    onDelete={canEdit ? () => deleteTx(tx) : undefined}
                  />
                ))}
              </div>
            </section>
          );
        })
      )}
    </>
  );
}
