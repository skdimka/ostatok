import type { SummaryResponse } from '@ostatok/shared';
import { useState } from 'react';
import { useCatalog, useSummary } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { PeriodBar, usePeriodParam } from '../components/PeriodBar';
import { useShell } from '../components/Shell';
import { formatRub } from '../lib/format';

type Line = SummaryResponse['expenses'][number];
const plan = { display: 'block', fontSize: 13, fontWeight: 700 } as const;

/** Полоска «факт из плана»: красная, если вышли за план. */
function Meter({ plan, fact }: { plan: number; fact: number }) {
  const over = fact > plan;
  const pct = plan > 0 ? Math.min(100, (fact / plan) * 100) : fact > 0 ? 100 : 0;
  return (
    <div className="bar" style={{ height: 8, margin: '6px 0 0' }}>
      <i style={{ width: `${pct}%`, background: over ? 'var(--minus)' : undefined }} />
    </div>
  );
}

/** Справа: перерасход, остаток по плану или «ровно». */
function Diff({ plan, fact }: { plan: number; fact: number }) {
  const d = plan - fact;
  if (d < 0)
    return (
      <span className="num neg" style={{ fontWeight: 900, whiteSpace: 'nowrap' }}>
        +{formatRub(-d)}
      </span>
    );
  if (d > 0)
    return (
      <span className="num muted" style={{ whiteSpace: 'nowrap', fontSize: 14 }}>
        ещё {formatRub(d)}
      </span>
    );
  return <span className="muted">✓</span>;
}

/** План и факт периода по категориям и статьям — где вышел перерасход. */
export function PeriodPage() {
  const { budgetId } = useShell();
  const [key, setKey] = usePeriodParam();
  const summary = useSummary(budgetId, key);
  const catalog = useCatalog(budgetId);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [onlyOver, setOnlyOver] = useState(false);

  const s = summary.data;
  if (!s || !catalog.data) return <div className="empty">🦔 Загружаю…</div>;

  const byCat = new Map<string, Line[]>();
  for (const l of s.expenses) byCat.set(l.categoryId, [...(byCat.get(l.categoryId) ?? []), l]);
  const cats = catalog.data.categories
    .filter((c) => byCat.has(c.id))
    .map((c) => {
      const lines = byCat.get(c.id)!;
      const plan = lines.reduce((a, l) => a + l.plan, 0);
      const fact = lines.reduce((a, l) => a + l.fact, 0);
      return { c, lines, plan, fact };
    })
    .filter((x) => x.plan > 0 || x.fact > 0);
  const overCats = cats.filter((x) => x.fact > x.plan);
  const shown = onlyOver ? overCats : cats;
  const planTotal = cats.reduce((a, x) => a + x.plan, 0);
  const factTotal = cats.reduce((a, x) => a + x.fact, 0);
  const overTotal = overCats.reduce((a, x) => a + x.fact - x.plan, 0);
  // Временные деньги (рассрочка, займ) — не доход
  const earned = s.incomes.filter((i) => i.earning);
  const incPlan = earned.reduce((a, i) => a + i.plan, 0);
  const incFact = earned.reduce((a, i) => a + i.fact, 0);
  const articleName = (cId: string, aId: string | null) =>
    aId
      ? (catalog.data!.categories.find((c) => c.id === cId)?.articles.find((a) => a.id === aId)
          ?.name ?? 'статья')
      : 'без статьи';

  return (
    <>
      <BackTitle to="/">План и факт</BackTitle>
      <PeriodBar {...s} onChange={setKey} />

      <section className="card plan-sum num" style={{ margin: '14px var(--gx) 0' }}>
        <span>Потрачено</span>
        <b>
          {formatRub(factTotal)}
          <small className="muted" style={plan}>
            из {formatRub(planTotal)}
          </small>
        </b>
        <span>Пришло</span>
        <b>
          {formatRub(incFact)}
          <small className="muted" style={plan}>
            из {formatRub(incPlan)}
          </small>
        </b>
        <span className="tot">Перерасход</span>
        <span className={`tot ${overTotal > 0 ? 'neg' : 'pos'}`}>
          {overTotal > 0 ? formatRub(overTotal) : 'нет 👍'}
        </span>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>Расходы</span>
          <span>сверх плана / осталось</span>
        </div>
        {overCats.length > 0 && (
          <div className="seg" style={{ marginBottom: 10 }}>
            <button className={onlyOver ? '' : 'on'} onClick={() => setOnlyOver(false)}>
              Все · {cats.length}
            </button>
            <button className={onlyOver ? 'on' : ''} onClick={() => setOnlyOver(true)}>
              Перерасход · {overCats.length}
            </button>
          </div>
        )}
        <div className="list">
          {shown.length === 0 && <div className="empty">В этом периоде пока пусто</div>}
          {shown.map(({ c, lines, plan, fact }) => {
            const withArticles = lines.some((l) => l.articleId);
            const isOpen = open.has(c.id);
            return (
              <div key={c.id}>
                <button
                  className="li"
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    cursor: withArticles ? 'pointer' : 'default',
                  }}
                  onClick={() => {
                    if (!withArticles) return;
                    const next = new Set(open);
                    if (isOpen) next.delete(c.id);
                    else next.add(c.id);
                    setOpen(next);
                  }}
                >
                  <span className="ico">{c.icon ?? '•'}</span>
                  <span className="t" style={{ minWidth: 0 }}>
                    {c.name} {withArticles && <span className="muted">{isOpen ? '▴' : '▾'}</span>}
                    <small className="num">
                      {formatRub(fact)} из {formatRub(plan)}
                    </small>
                    <Meter plan={plan} fact={fact} />
                  </span>
                  <Diff plan={plan} fact={fact} />
                </button>
                {isOpen &&
                  lines
                    .filter((l) => l.plan > 0 || l.fact > 0)
                    .map((l) => (
                      <div
                        key={`${l.categoryId}/${l.articleId}`}
                        className="li"
                        style={{ paddingLeft: 64 }}
                      >
                        <span className="t" style={{ fontSize: 14, minWidth: 0 }}>
                          {articleName(l.categoryId, l.articleId)}
                          <small className="num">
                            {formatRub(l.fact)} из {formatRub(l.plan)}
                          </small>
                          <Meter plan={l.plan} fact={l.fact} />
                        </span>
                        <Diff plan={l.plan} fact={l.fact} />
                      </div>
                    ))}
              </div>
            );
          })}
        </div>
        <p className="muted" style={{ fontSize: 12, margin: '8px 4px 0' }}>
          Перерасход считается по категории: если в одной статье сэкономили, а в другой той же
          категории потратили больше — одно гасит другое.
        </p>
      </section>

      {s.incomes.some((i) => i.plan > 0 || i.fact > 0) && (
        <section className="sec">
          <div className="sec-h">
            <span>Доходы</span>
            <span>пришло из плана</span>
          </div>
          <div className="list">
            {s.incomes
              .filter((i) => i.plan > 0 || i.fact > 0)
              .map((i) => (
                <div key={i.incomeTypeId} className="li">
                  <span className="ico">{i.earning ? '💰' : '⏳'}</span>
                  <span className="t" style={{ minWidth: 0 }}>
                    {i.name}
                    <small className="num">
                      {formatRub(i.fact)} из {formatRub(i.plan)}
                    </small>
                    <div className="bar" style={{ height: 8, margin: '6px 0 0' }}>
                      <i
                        style={{
                          width: `${i.plan ? Math.min(100, (i.fact / i.plan) * 100) : 100}%`,
                          background: 'var(--plus)',
                        }}
                      />
                    </div>
                  </span>
                  <span className="num muted" style={{ whiteSpace: 'nowrap', fontSize: 14 }}>
                    {!i.earning
                      ? 'временные'
                      : i.fact >= i.plan
                        ? '✓'
                        : `ждём ${formatRub(i.plan - i.fact)}`}
                  </span>
                </div>
              ))}
          </div>
        </section>
      )}
      <div style={{ height: 24 }} />
    </>
  );
}
