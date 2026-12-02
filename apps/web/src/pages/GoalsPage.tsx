import type { CatalogResponse, GoalDto } from '@ostatok/shared';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useCatalog, useGoals } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { Wishes } from '../components/Wishes';
import { setActiveBudget } from '../lib/activeBudget';
import { ddmm, formatRub } from '../lib/format';

const pct = (a: number, b: number | null) => (b ? Math.min(100, (a / b) * 100) : 0);

function lineName(
  c: CatalogResponse | undefined,
  categoryId: string | null,
  articleId: string | null,
) {
  const cat = c?.categories.find((x) => x.id === categoryId);
  const art = cat?.articles.find((x) => x.id === articleId);
  return cat ? (art && art.name !== cat.name ? `${cat.name} · ${art.name}` : cat.name) : '';
}

export function GoalsPage() {
  const { budgetId, openEntry, budget, budgets } = useShell();
  // Общий бюджет: открытый, если он общий, иначе первый из общих
  const sharedBudget = budget.kind === 'shared' ? budget : budgets.find((b) => b.kind === 'shared');
  const goals = useGoals(budgetId);
  const catalog = useCatalog(budgetId);
  const navigate = useNavigate();
  const [tab, setTab] = useState<'mine' | 'shared'>('mine');

  const list = goals.data ?? [];
  const main = list.find((g) => g.kind === 'goal');
  const otherGoals = list.filter((g) => g.kind === 'goal' && g !== main);
  const jars = list.filter((g) => g.kind === 'jar');
  const debts = list.filter((g) => g.kind === 'debt');

  /** «Отложить»: на счёт цели — переводом, в строку плана — расходом. */
  const contribute = (g: GoalDto) => {
    if (g.accountId) return openEntry({ mode: 'transfer', toAccountId: g.accountId });
    const left = g.thisPeriod ? Math.max(g.thisPeriod.plan - g.thisPeriod.fact, 0) : 0;
    openEntry({
      mode: 'new',
      categoryId: g.categoryId ?? undefined,
      articleId: g.articleId,
      amount: left || g.perPeriod || undefined,
    });
  };

  const progressNote = (g: GoalDto) => {
    if (g.left === 0) return 'цель достигнута 🎉';
    if (g.perPeriod && g.periodsLeft)
      return `${formatRub(g.perPeriod)} за период · ${g.periodsLeft} периодов до ${ddmm(g.deadline!)}`;
    if (g.thisPeriod?.plan)
      return `в плане ${formatRub(g.thisPeriod.plan)} за период · внесено ${formatRub(g.thisPeriod.fact)}`;
    return 'срок не задан';
  };

  return (
    <>
      <BackTitle>Цели</BackTitle>
      <div className="seg" style={{ margin: '12px var(--gx) 0' }}>
        <button className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>
          Мои
        </button>
        <button className={tab === 'shared' ? 'on' : ''} onClick={() => setTab('shared')}>
          Общие
        </button>
      </div>

      {tab === 'shared' ? (
        sharedBudget ? (
          <>
            {sharedBudget.id !== budgetId && (
              <div className="note">
                <span style={{ fontSize: 22 }}>💑</span>
                <span style={{ flex: 1 }}>«{sharedBudget.name}» — цели и план там</span>
                <button
                  className="btn"
                  style={{ width: 'auto', padding: '10px 14px', fontSize: 13 }}
                  onClick={() => setActiveBudget(sharedBudget.id)}
                >
                  Открыть
                </button>
              </div>
            )}
            <Wishes budgetId={sharedBudget.id} canEdit={sharedBudget.role !== 'viewer'} />
          </>
        ) : (
          <section className="card hero center">
            <div className="mascot" style={{ margin: '0 auto 10px' }}>
              🦔
            </div>
            <div style={{ fontSize: 18, fontWeight: 900 }}>Копите вместе</div>
            <p className="muted" style={{ fontSize: 14, margin: '6px 0 14px' }}>
              Общие цели, желания и крупные планы. Каждый видит только общее — личные траты остаются
              личными.
            </p>
            <Link className="btn" to="/shared" style={{ textDecoration: 'none' }}>
              Пригласить партнёра
            </Link>
          </section>
        )
      ) : goals.isPending ? (
        <div className="empty">🦔 Загружаю…</div>
      ) : (
        <>
          {main ? (
            <section className="card hero">
              <div className="row" style={{ justifyContent: 'flex-start', gap: 12 }}>
                <span className="ico">{main.icon ?? '🎯'}</span>
                <span style={{ fontSize: 17 }}>
                  {main.name}
                  {main.target && (
                    <small className="muted num" style={{ display: 'block', fontSize: 12 }}>
                      цель {formatRub(main.target)}
                    </small>
                  )}
                </span>
              </div>
              <div className="big num" style={{ fontSize: 34, marginTop: 10, textAlign: 'left' }}>
                {formatRub(main.saved)}
                {main.target && (
                  <span className="muted" style={{ fontSize: 18 }}>
                    {' '}
                    / {formatRub(main.target)}
                  </span>
                )}
              </div>
              {main.target && (
                <div className="bar">
                  <i style={{ width: `${Math.max(pct(main.saved, main.target), 1.5)}%` }} />
                </div>
              )}
              <div className="muted num" style={{ fontSize: 13 }}>
                {main.target && `${pct(main.saved, main.target).toFixed(1).replace('.', ',')}% · `}
                {progressNote(main)}
              </div>
              <div className="actions" style={{ margin: '16px 0 0' }}>
                <button className="btn" onClick={() => contribute(main)}>
                  Отложить
                </button>
                <button className="btn ghost" onClick={() => navigate(`/goals/${main.id}`)}>
                  Изменить
                </button>
              </div>
            </section>
          ) : (
            <section className="card hero center">
              <div className="mascot" style={{ margin: '0 auto 10px' }}>
                🛟
              </div>
              <div style={{ fontSize: 17, fontWeight: 900 }}>Начни с подушки</div>
              <p className="muted" style={{ fontSize: 14, margin: '6px 0 0' }}>
                Запас на 3 месяца расходов спасает, когда что-то идёт не по плану.
              </p>
            </section>
          )}

          {otherGoals.length > 0 && (
            <GoalList title="Цели" right="прогресс" items={otherGoals} catalog={catalog.data}>
              {(g) => (
                <>
                  <small className="num">{progressNote(g)}</small>
                  {g.target && (
                    <span className="mini" style={{ display: 'block' }}>
                      <i style={{ width: `${pct(g.saved, g.target)}%` }} />
                    </span>
                  )}
                </>
              )}
            </GoalList>
          )}

          {jars.length > 0 && (
            <GoalList
              title="Копилки"
              right="отложено / потрачено"
              items={jars}
              catalog={catalog.data}
              value={(g) => {
                const bal = g.saved - g.spent;
                return (
                  <span className={`v num ${bal < 0 ? 'neg' : bal > 0 ? 'pos' : ''}`}>
                    {bal > 0 ? '+' : ''}
                    {formatRub(bal)}
                  </span>
                );
              }}
            >
              {(g) => (
                <small className="num">
                  {formatRub(g.saved)} / {formatRub(g.spent)}
                </small>
              )}
            </GoalList>
          )}
          {jars.some((j) => j.saved - j.spent < 0) && (
            <p className="muted" style={{ fontSize: 13, margin: '8px 20px 0' }}>
              🦔 Копилка в минусе — тратили больше, чем откладывали. Добавь взнос в план.
            </p>
          )}

          {debts.length > 0 && (
            <GoalList
              title="Долги и рассрочки"
              right="осталось"
              items={debts}
              catalog={catalog.data}
              value={(g) => <span className="v num">{formatRub(g.left ?? 0)}</span>}
            >
              {(g) => (
                <small className="num">
                  {g.thisPeriod?.plan
                    ? `платёж ${formatRub(g.thisPeriod.plan)} · ${
                        g.thisPeriod.fact >= g.thisPeriod.plan ? 'оплачен ✓' : 'не оплачен'
                      }`
                    : `выплачено ${formatRub(g.saved)}`}
                </small>
              )}
            </GoalList>
          )}

          <section className="sec">
            <Link className="btn ghost" to="/goals/new" style={{ textDecoration: 'none' }}>
              + Цель, копилка или долг
            </Link>
          </section>
        </>
      )}
    </>
  );
}

function GoalList({
  title,
  right,
  items,
  catalog,
  value,
  children,
}: {
  title: string;
  right: string;
  items: GoalDto[];
  catalog: CatalogResponse | undefined;
  value?: (g: GoalDto) => ReactNode;
  children: (g: GoalDto) => ReactNode;
}) {
  return (
    <section className="sec">
      <div className="sec-h">
        <span>{title}</span>
        <span>{right}</span>
      </div>
      <div className="list">
        {items.map((g) => (
          <Link key={g.id} to={`/goals/${g.id}`} className="li" style={{ textDecoration: 'none' }}>
            <span className="ico">{g.icon ?? '🎯'}</span>
            <span className="t">
              {g.name}
              {children(g)}
              {!g.accountId && g.kind !== 'debt' && (
                <small>{lineName(catalog, g.categoryId, g.articleId)}</small>
              )}
            </span>
            {value?.(g)}
          </Link>
        ))}
      </div>
    </section>
  );
}
