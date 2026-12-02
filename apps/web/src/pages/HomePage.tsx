import type { SummaryResponse } from '@ostatok/shared';
import { daysInclusive } from '@ostatok/core';
import { Link } from 'react-router';
import {
  useAccounts,
  useCatalog,
  useOutboxSize,
  useSummary,
  useTemplates,
  useTransactions,
} from '../api/hooks';
import { useState } from 'react';
import { BudgetSwitcher } from '../components/BudgetSwitcher';
import { FirstSteps } from '../components/FirstSteps';
import { MoveSheet } from '../components/MoveSheet';
import { PeriodBar, usePeriodParam } from '../components/PeriodBar';
import { useShell } from '../components/Shell';
import { UnsortedBanner } from '../components/UnsortedBanner';
import { TxRow } from '../components/TxRow';
import { ddmm, formatRub, localToday } from '../lib/format';
import { mergeTransfers } from '../lib/transfers';

type Line = SummaryResponse['expenses'][number];
const CTA = { width: 'auto', padding: '10px 14px', fontSize: 13, textDecoration: 'none' } as const;
const left = (l: Line) => Math.max(l.plan - l.fact, 0);
const over = (l: Line) => Math.max(l.fact - l.plan, 0);

function mascotSays(s: SummaryResponse, name: string | null): string {
  const t = s.totals;
  const hi = name ? `${name}, ` : '';
  if (t.plannedExpenses === 0) return `${hi}составь план на период — и я покажу, хватает ли денег.`;
  if (t.remainder < 0) {
    if (t.remainderWithExpected >= 0)
      return `${hi}пока не хватает, но с ожидаемой зарплатой выйдешь в плюс.`;
    if (t.remainderIfAllMet >= 0)
      return `${hi}не хватает. Если добьёшь цель по подработке — хватит.`;
    return `${hi}не хватает ${formatRub(-t.remainder)}. Подвинь что-нибудь в плане.`;
  }
  if (t.toPay === 0) return `${hi}всё по плану оплачено. Свободно ${formatRub(t.remainder)} 🎉`;
  return `${hi}хватает! После всех платежей останется ${formatRub(t.remainder)}.`;
}

export function HomePage({ name }: { name: string | null }) {
  const { budgetId, openEntry, toast, budget, canEdit, deleteTx } = useShell();
  const [moving, setMoving] = useState(false);
  const accounts = useAccounts(budgetId);
  const templates = useTemplates(budgetId);
  const [key, setKey] = usePeriodParam();
  const summary = useSummary(budgetId, key);
  const catalog = useCatalog(budgetId);
  const s = summary.data;
  const txs = useTransactions(budgetId, s?.period.start, s?.period.end);
  const pending = useOutboxSize();
  const q = key === 'current' ? '' : `?p=${key}`;

  if (summary.isPending) return <div className="empty">🦔 Считаю…</div>;
  if (!s) return <div className="empty">Не удалось загрузить период</div>;

  const t = s.totals;
  // Списки — по категориям, как и «Остаток»: статьи внутри категории гасят друг друга
  const cats = new Map<string, Line & { lines: Line[] }>();
  for (const l of s.expenses) {
    const c = cats.get(l.categoryId) ?? {
      ...l,
      articleId: null,
      name: l.name.split(' · ')[0]!,
      plan: 0,
      fact: 0,
      carriedOver: 0,
      lines: [],
    };
    c.plan += l.plan;
    c.fact += l.fact;
    c.carriedOver += l.carriedOver;
    c.lines.push(l);
    cats.set(l.categoryId, c);
  }
  const toPay = [...cats.values()].filter((c) => left(c) > 0);
  const overList = [...cats.values()].filter((c) => over(c) > 0);
  const detail = (c: Line & { lines: Line[] }) =>
    c.lines
      .filter((l) => l.articleId && left(l) > 0)
      .map((l) => l.name.split(' · ')[1])
      .join(', ');
  const variable = s.incomes.filter((i) => i.earning && !i.guaranteed && i.plan > 0);
  const varPlan = variable.reduce((a, i) => a + i.plan, 0);
  const varFact = variable.reduce((a, i) => a + i.fact, 0);

  return (
    <>
      <div className="row" style={{ padding: '14px var(--gx) 0' }}>
        <BudgetSwitcher />
        <span className="streak" title="Дней подряд с записями">
          🔥 <span className="num">{s.streak}</span>
        </span>
      </div>
      <PeriodBar {...s} onChange={setKey} />

      <section className="card hero">
        <div className="ask" style={{ marginBottom: 0, alignItems: 'flex-start' }}>
          <div className="mascot small">🦔</div>
          <div className="bubble">{mascotSays(s, name)}</div>
        </div>
        <div className="label">Остаток</div>
        <div className={`big num ${t.remainder < 0 ? 'neg' : 'pos'}`}>{formatRub(t.remainder)}</div>
        <div className="sub">
          {t.remainder < 0 ? 'не хватает до конца периода' : 'свободно сверх плана'}
        </div>

        {t.expectedIncome > 0 && (
          <div className="side row">
            <span>💼 Ожидается зарплата</span>
            <span className="num">+{formatRub(t.expectedIncome)}</span>
          </div>
        )}

        {varPlan > 0 && (
          <div className="side">
            <div className="row">
              <span>🎯 Цель по подработке</span>
              <span className="num">
                {formatRub(varFact)} / {formatRub(varPlan)}
              </span>
            </div>
            <div className="bar">
              <i style={{ width: `${Math.min(100, (varFact / varPlan) * 100)}%` }} />
            </div>
            <div className="muted" style={{ fontSize: 13 }}>
              {t.variableIncomeLeft > 0
                ? `ещё ${formatRub(t.variableIncomeLeft)} — тогда остаток ${formatRub(t.remainderIfAllMet)}`
                : 'цель выполнена 💪'}
            </div>
          </div>
        )}

        <details>
          <summary>как считается</summary>
          <div className="calc num">
            <span>на счетах</span>
            <span>{formatRub(t.money)}</span>
            <span>осталось оплатить по плану</span>
            <span>−{formatRub(t.toPay)}</span>
            {t.overspend > 0 && (
              <>
                <span>
                  перерасход сверх плана
                  <small className="muted" style={{ display: 'block', fontSize: 12 }}>
                    уже списан со счетов
                  </small>
                </span>
                <span className="neg">{formatRub(t.overspend)}</span>
              </>
            )}
            <b>остаток</b>
            <b>{formatRub(t.remainder)}</b>
            {t.expectedIncome > 0 && (
              <>
                <span>с ожидаемой зарплатой</span>
                <span>{formatRub(t.remainderWithExpected)}</span>
              </>
            )}
          </div>
        </details>
        <Link
          className="btn ghost"
          style={{ marginTop: 14, textDecoration: 'none', display: 'block', textAlign: 'center' }}
          to={key === 'current' ? '/period' : `/period?p=${key}`}
        >
          📊 План и факт
        </Link>

        {s.isCurrent && t.remainder < 0 && t.toPay > 0 && (
          <button className="btn" style={{ marginTop: 16 }} onClick={() => setMoving(true)}>
            Что подвинуть?
          </button>
        )}
        {s.isCurrent &&
          t.remainder > 0 &&
          accounts.data?.some((a) => a.type === 'savings' && !a.archived) && (
            <button
              className="btn plus"
              style={{ marginTop: 16 }}
              onClick={() => openEntry({ mode: 'transfer' })}
            >
              🛟 Отложить в подушку
            </button>
          )}
      </section>

      {s.isCurrent && budget.kind === 'personal' && (
        <FirstSteps
          planned={t.plannedExpenses > 0}
          recorded={(txs.data?.length ?? 0) > 0 || s.streak > 0}
          savings={accounts.data?.some((a) => a.type === 'savings') ?? false}
          templates={(templates.data?.length ?? 0) > 0}
          q={q}
        />
      )}

      {s.isCurrent && s.previousNeedsClose && s.previousKey ? (
        <div className="note">
          <span style={{ fontSize: 24 }}>🏁</span>
          <span style={{ flex: 1 }}>
            Новый период начался!
            <small className="muted" style={{ display: 'block', fontSize: 12 }}>
              подведём итоги прошлого и сверим счета
            </small>
          </span>
          <Link className="btn" style={CTA} to={`/close?p=${s.previousKey}`}>
            Закрыть
          </Link>
        </div>
      ) : (
        s.isCurrent &&
        !s.closed &&
        daysInclusive(localToday(), s.period.end) <= 2 && (
          <div className="note">
            <span style={{ fontSize: 24 }}>🏁</span>
            <span style={{ flex: 1 }}>Период закончится {ddmm(s.period.end)}</span>
            <Link className="btn" style={CTA} to="/close">
              Закрыть
            </Link>
          </div>
        )
      )}

      <UnsortedBanner where="home" />

      {pending > 0 && (
        <div className="note">
          <span style={{ fontSize: 22 }}>📡</span>
          <span>{pending} опер. ждут сети — отправлю сам</span>
        </div>
      )}

      {t.plannedExpenses === 0 && (
        <div className="note">
          <span style={{ fontSize: 22 }}>📋</span>
          <span style={{ flex: 1 }}>План на период пустой</span>
          <Link
            className="btn"
            style={{ width: 'auto', padding: '10px 14px', fontSize: 13, textDecoration: 'none' }}
            to={`/plan${q}`}
          >
            Составить
          </Link>
        </div>
      )}

      {toPay.length > 0 && (
        <section className="sec">
          <div className="sec-h">
            <span>Осталось оплатить</span>
            <b className="num">{formatRub(t.toPay)}</b>
          </div>
          <div className="list">
            {toPay.map((l) => (
              <button
                key={l.categoryId}
                className="li"
                onClick={() =>
                  openEntry({
                    mode: 'new',
                    categoryId: l.categoryId,
                    // одна строка плана со статьёй — подставим её
                    articleId: l.lines.length === 1 ? l.lines[0]!.articleId : null,
                    amount: left(l),
                  })
                }
              >
                <span className="ico">{l.icon ?? '•'}</span>
                <span className="t">
                  {l.name}
                  {l.carriedOver > 0 && <span className="tag">перенос</span>}
                  <small className="num">
                    {formatRub(l.fact)} из {formatRub(l.plan)}
                    {detail(l) && ` · ${detail(l)}`}
                  </small>
                  <span className="mini" style={{ display: 'block' }}>
                    <i style={{ width: `${Math.min(100, (l.fact / l.plan) * 100)}%` }} />
                  </span>
                </span>
                <span className="v num">{formatRub(left(l))}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {overList.length > 0 && (
        <section className="sec">
          <div className="sec-h">
            <span>Перерасход</span>
            <b className="num neg">{formatRub(t.overspend)}</b>
          </div>
          <div className="list">
            {overList.map((l) => (
              <div key={l.categoryId} className="li">
                <span className="ico">{l.icon ?? '•'}</span>
                <span className="t">
                  {l.name}
                  <small className="num">
                    {l.plan
                      ? `план ${formatRub(l.plan)} · потрачено ${formatRub(l.fact)}`
                      : 'не было в плане'}
                  </small>
                </span>
                <span className="v num neg">+{formatRub(over(l))}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="sec">
        <div className="sec-h">
          <span>Последние</span>
          <Link to={`/operations${q}`} style={{ color: 'var(--accent)', fontSize: 13 }}>
            все ›
          </Link>
        </div>
        <div className="list">
          {txs.data?.length ? (
            mergeTransfers(txs.data)
              .slice(0, 5)
              .map((tx) => (
                <TxRow
                  key={tx.id}
                  tx={tx}
                  catalog={catalog.data}
                  onClick={() => openEntry({ mode: 'edit', tx })}
                  onDelete={canEdit ? () => deleteTx(tx) : undefined}
                />
              ))
          ) : (
            <div className="empty">Пока пусто. Нажми «+», чтобы записать трату</div>
          )}
        </div>
      </section>
      {moving && (
        <MoveSheet
          budgetId={budgetId}
          summary={s}
          onClose={() => setMoving(false)}
          onDone={toast}
        />
      )}
    </>
  );
}
