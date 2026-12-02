import type { UnsortedResponse } from '@ostatok/shared';
import { useState } from 'react';
import { ApiError } from '../api/client';
import { useAccounts, useCatalog, useResolveUnsorted, useUnsorted } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { ddmm, formatRub, plural } from '../lib/format';

type Group = UnsortedResponse['groups'][number];
const ICON: Record<string, string> = { card: '💳', cash: '💵', savings: '🏦', credit: '💳' };

/**
 * «Разобрать»: операции из выписок, на которые ответили «позже».
 * Группа «один получатель» — один ответ: мой счёт (перевод), категория или доход.
 */
export function SortPage() {
  const { budgetId } = useShell();
  const unsorted = useUnsorted(budgetId);
  const u = unsorted.data;

  return (
    <>
      <BackTitle>Разобрать операции</BackTitle>
      {!u ? (
        <div className="empty">🦔 Загружаю…</div>
      ) : u.count === 0 ? (
        <section className="card hero center">
          <div className="mascot" style={{ margin: '0 auto 10px' }}>
            🦔
          </div>
          <div style={{ fontSize: 18, fontWeight: 900 }}>Всё разобрано</div>
          <p className="muted" style={{ fontSize: 14, margin: '6px 0 0' }}>
            Отчёты и аналитика учитывают все операции.
          </p>
        </section>
      ) : (
        <>
          <p className="muted" style={{ fontSize: 13, margin: '8px 20px 0' }}>
            {u.count} {plural(u.count, ['операция', 'операции', 'операций'])} на{' '}
            {formatRub(u.total)} без категорий. Отвечай на группу целиком — сверху самые крупные.
            Деньги на счетах уже верные, меняются только категории в отчётах.
          </p>
          <section className="sec">
            {u.groups.map((g) => (
              <SortCard key={g.key} g={g} />
            ))}
          </section>
        </>
      )}
    </>
  );
}

function SortCard({ g }: { g: Group }) {
  const { budgetId, toast } = useShell();
  const catalog = useCatalog(budgetId);
  const accounts = useAccounts(budgetId);
  const resolve = useResolveUnsorted(budgetId);
  const own = (accounts.data ?? []).filter((a) => !a.archived && a.id !== g.accountId);
  const [kind, setKind] = useState<'account' | 'category' | 'income' | null>(
    g.looksTransfer && own.length ? 'account' : null,
  );
  const [accountId, setAccountId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [articleId, setArticleId] = useState<string | null>(null);
  const [incomeTypeId, setIncomeTypeId] = useState<string | null>(null);
  const [remember, setRemember] = useState(true);
  const cat = catalog.data?.categories.find((c) => c.id === categoryId);

  const ready =
    (kind === 'account' && accountId) ||
    (kind === 'category' && categoryId) ||
    (kind === 'income' && incomeTypeId);

  async function submit() {
    try {
      await resolve.mutateAsync({
        txIds: g.txIds,
        action:
          kind === 'account'
            ? { kind: 'account', accountId: accountId! }
            : kind === 'category'
              ? { kind: 'category', categoryId: categoryId!, articleId, remember }
              : { kind: 'income', incomeTypeId: incomeTypeId! },
      });
      toast(`Разобрано: ${g.count} ${plural(g.count, ['операция', 'операции', 'операций'])}`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Не получилось');
    }
  }

  const tab = (k: typeof kind, label: string) => (
    <button
      className={`chip${kind === k ? ' on' : ''}`}
      style={{ fontSize: 13 }}
      onClick={() => setKind(k)}
    >
      {label}
    </button>
  );

  return (
    <div className="card" style={{ marginBottom: 12, padding: 14 }}>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <span>
          {g.looksTransfer && (
            <span className="tag" style={{ marginLeft: 0, marginRight: 6 }}>
              перевод?
            </span>
          )}
          {g.title}
          <small className="muted" style={{ display: 'block', fontSize: 12 }}>
            {g.count} {plural(g.count, ['операция', 'операции', 'операций'])} · {ddmm(g.from)}
            {g.from !== g.to ? `–${ddmm(g.to)}` : ''}
          </small>
        </span>
        <b className={`num ${g.sign > 0 ? 'pos' : ''}`}>
          {g.sign > 0 ? '+' : ''}
          {formatRub(g.total)}
        </b>
      </div>

      <div className="chips" style={{ margin: '10px 0 0' }}>
        {/* Похоже на перевод — сначала «мой счёт», иначе сначала расход/доход */}
        {g.looksTransfer && own.length > 0 && tab('account', '↔ Мой счёт')}
        {g.sign < 0 ? tab('category', 'Расход') : tab('income', 'Доход')}
        {!g.looksTransfer && own.length > 0 && tab('account', '↔ Мой счёт')}
      </div>
      {g.looksTransfer && kind !== 'account' && (
        <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
          Перевод другому человеку — это расход («Подарки», «Долги»…); на свой счёт — «Мой счёт».
        </p>
      )}

      {kind === 'account' && (
        <>
          <div className="chips scroll" style={{ margin: '8px -14px 0' }}>
            {own.map((a) => (
              <button
                key={a.id}
                className={`chip${a.id === accountId ? ' on' : ''}`}
                onClick={() => setAccountId(a.id)}
              >
                {ICON[a.type]} {a.name}
              </button>
            ))}
          </div>
          <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
            {g.counterRef
              ? `Станут переводами, договор ${g.counterRef} запомню`
              : 'Станут переводами между твоими счетами — не расход и не доход'}
          </p>
        </>
      )}
      {kind === 'category' && (
        <>
          <div className="chips scroll" style={{ margin: '8px -14px 0' }}>
            {catalog.data?.categories.map((c) => (
              <button
                key={c.id}
                className={`chip${c.id === categoryId ? ' on' : ''}`}
                onClick={() => {
                  setCategoryId(c.id);
                  setArticleId(null);
                }}
              >
                {c.icon} {c.name}
              </button>
            ))}
          </div>
          {cat && cat.articles.length > 0 && (
            <div className="chips scroll" style={{ margin: '0 -14px' }}>
              {cat.articles.map((a) => (
                <button
                  key={a.id}
                  className={`chip${a.id === articleId ? ' on' : ''}`}
                  onClick={() => setArticleId(a.id === articleId ? null : a.id)}
                >
                  {a.name}
                </button>
              ))}
            </div>
          )}
          <label className="ck" style={{ borderTop: 0, padding: '4px 0 0' }}>
            <input type="checkbox" checked={remember} onChange={() => setRemember(!remember)} />
            <span className="t">⚡ запомнить — в следующих выписках разложу сам</span>
          </label>
        </>
      )}
      {kind === 'income' && (
        <div className="chips scroll" style={{ margin: '8px -14px 0' }}>
          {catalog.data?.incomeTypes.map((t) => (
            <button
              key={t.id}
              className={`chip${t.id === incomeTypeId ? ' on' : ''}`}
              onClick={() => setIncomeTypeId(t.id)}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}

      {kind && (
        <button
          className="btn"
          style={{ marginTop: 12, padding: 10, fontSize: 14 }}
          disabled={!ready || resolve.isPending}
          onClick={() => void submit()}
        >
          Готово
        </button>
      )}
    </div>
  );
}
