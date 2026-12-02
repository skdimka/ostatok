import type { CatalogResponse, TemplateSharesResponse } from '@ostatok/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client';
import { formatRub } from '../lib/format';

type Item = TemplateSharesResponse['items'][number];

/**
 * «Из шаблонов»: что шаблоны дают в этот период, по категориям.
 * ＋ кладёт сумму в черновик плана; строки, которые уже в плане, не дублируются.
 */
export function TemplatesSheet({
  budgetId,
  periodKey,
  catalog,
  inPlan,
  onAdd,
  onClose,
}: {
  budgetId: string;
  periodKey: string;
  catalog: CatalogResponse;
  /** Сколько сейчас в черновике плана по строке (0 — нет). */
  inPlan: (categoryId: string, articleId: string | null) => number;
  onAdd: (items: Item[]) => void;
  onClose: () => void;
}) {
  const shares = useQuery({
    queryKey: ['budgets', budgetId, 'template-shares', periodKey] as const,
    queryFn: () =>
      api<TemplateSharesResponse>(`/budgets/${budgetId}/periods/${periodKey}/plan/templates`),
  });
  const [open, setOpen] = useState<Set<string>>(new Set());

  const items = shares.data?.items ?? [];
  const groups = catalog.categories
    .map((c) => ({ c, items: items.filter((i) => i.categoryId === c.id) }))
    .filter((g) => g.items.length > 0);
  const isIn = (i: Item) => inPlan(i.categoryId, i.articleId) > 0;
  const missing = items.filter((i) => !isIn(i));
  const articleName = (cId: string, aId: string | null) =>
    aId
      ? (catalog.categories.find((c) => c.id === cId)?.articles.find((a) => a.id === aId)?.name ??
        'статья')
      : 'на всю категорию';

  const addBtn = (list: Item[], label = '＋') => {
    const todo = list.filter((i) => !isIn(i));
    return todo.length ? (
      <button
        className="chip"
        style={{ padding: '6px 12px', fontSize: 14, flexShrink: 0 }}
        onClick={() => onAdd(todo)}
        aria-label="Добавить в план"
      >
        {label}
      </button>
    ) : (
      <span className="muted" style={{ fontSize: 13, flexShrink: 0 }}>
        ✓ в плане
      </span>
    );
  };

  return (
    <>
      <div className="veil" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Из шаблонов">
        <button className="sheet-x" onClick={onClose} aria-label="Закрыть">
          ✕
        </button>
        <div className="grab" />
        <h3 style={{ margin: '0 0 4px', fontWeight: 900 }}>Из шаблонов</h3>
        <p className="muted" style={{ margin: '0 0 8px', fontSize: 14 }}>
          Суммы на этот период. ＋ добавит строку в план, то что уже в плане — не трогаю.
        </p>

        {shares.isPending ? (
          <div className="empty">🦔 Считаю…</div>
        ) : groups.length === 0 ? (
          <div className="empty">
            На этот период шаблоны ничего не дают.{' '}
            <Link to="/templates" onClick={onClose}>
              Шаблоны
            </Link>
          </div>
        ) : (
          groups.map(({ c, items: list }) => {
            const single = list.length === 1 && list[0]!.articleId === null;
            const isOpen = open.has(c.id);
            const total = list.reduce((s, i) => s + i.share, 0);
            return (
              <div key={c.id}>
                <div className="ck" style={{ cursor: 'default' }}>
                  <span className="ico">{c.icon ?? '•'}</span>
                  <button
                    className="t"
                    style={{
                      background: 'none',
                      border: 0,
                      padding: 0,
                      font: 'inherit',
                      color: 'inherit',
                      textAlign: 'left',
                      cursor: single ? 'default' : 'pointer',
                    }}
                    onClick={() => {
                      if (single) return;
                      const next = new Set(open);
                      if (isOpen) next.delete(c.id);
                      else next.add(c.id);
                      setOpen(next);
                    }}
                  >
                    {c.name} {!single && <span className="muted">{isOpen ? '▴' : '▾'}</span>}
                    <small className="num" style={{ display: 'block' }}>
                      {formatRub(total)}
                      {!single && ` · ${list.length} строк${list.length < 5 ? 'и' : ''}`}
                    </small>
                  </button>
                  {addBtn(list, single ? '＋' : '＋ все')}
                </div>
                {isOpen &&
                  list.map((i) => (
                    <div
                      key={i.templateId}
                      className="ck"
                      style={{ cursor: 'default', paddingLeft: 52, borderTop: 0 }}
                    >
                      <span className="t" style={{ fontSize: 14 }}>
                        {articleName(i.categoryId, i.articleId)}
                        <small className="num" style={{ display: 'block' }}>
                          {formatRub(i.share)}
                          {isIn(i) && ` · в плане ${formatRub(inPlan(i.categoryId, i.articleId))}`}
                        </small>
                      </span>
                      {addBtn([i])}
                    </div>
                  ))}
              </div>
            );
          })
        )}

        {missing.length > 0 && (
          <button className="btn ghost" style={{ marginTop: 14 }} onClick={() => onAdd(missing)}>
            Добавить всё · {formatRub(missing.reduce((s, i) => s + i.share, 0))}
          </button>
        )}
        <button className="btn" style={{ marginTop: 10 }} onClick={onClose}>
          Готово
        </button>
      </div>
    </>
  );
}
