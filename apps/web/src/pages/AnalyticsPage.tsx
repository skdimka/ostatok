import type { AnalyticsResponse } from '@ostatok/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api/client';
import { usePlan, useSavePlan } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { UnsortedBanner } from '../components/UnsortedBanner';
import { ddmm, formatRub } from '../lib/format';

const MONTHS = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
];
const pct = (v: number) => `${Math.round(v * 1000) / 10}`.replace('.', ',') + '%';

export function AnalyticsPage() {
  const { budgetId, toast } = useShell();
  const data = useQuery({
    queryKey: ['budgets', budgetId, 'analytics'] as const,
    queryFn: () => api<AnalyticsResponse>(`/budgets/${budgetId}/analytics?periods=6`),
  });
  const a = data.data;
  const plan = usePlan(budgetId, 'current');
  const save = useSavePlan(budgetId, plan.data?.period.key ?? 'current');

  /** «Поднять план»: строка категории подгоняется так, чтобы категория в сумме стала suggested. */
  async function raise(categoryId: string, suggested: number) {
    if (!plan.data) return;
    const lines = plan.data.expenses.filter((e) => e.categoryId === categoryId);
    const articles = lines.filter((e) => e.articleId).reduce((s, e) => s + e.amount, 0);
    const catLine = Math.max(suggested - articles, 0);
    const others = plan.data.expenses.filter((e) => !(e.categoryId === categoryId && !e.articleId));
    await save.mutateAsync({
      expenses: [
        ...others.map(({ categoryId: c, articleId, amount }) => ({
          categoryId: c,
          articleId,
          amount,
        })),
        ...(catLine ? [{ categoryId, articleId: null, amount: catLine }] : []),
      ],
      incomes: plan.data.incomes,
    });
    toast('План поднят — остаток стал честнее');
    void data.refetch();
  }

  if (!a) return <div className="empty">🦔 Считаю…</div>;
  const max = Math.max(1, ...a.periods.flatMap((p) => [p.income, p.expense]));
  const monthName = MONTHS[Number(a.month.month.slice(5, 7)) - 1];
  const top = a.month.categories[0]?.amount ?? 1;
  const base = a.month.income || a.month.expense || 1;

  return (
    <>
      <BackTitle>Аналитика</BackTitle>
      <UnsortedBanner where="report" />

      <section className="sec">
        <div className="ask" style={{ marginBottom: 0, alignItems: 'flex-start' }}>
          <div className="mascot small">🦔</div>
          <div className="bubble">
            {a.insight
              ? `${a.insight.name} ${a.insight.periods} периода подряд выше плана: обычно ${formatRub(a.insight.avgFact)} при плане ${formatRub(a.insight.plan)}. Поднять план, чтобы остаток был честным?`
              : 'Пока всё в пределах плана — так держать! Подсказки появятся, когда накопится история.'}
          </div>
        </div>
        {a.insight && (
          <button
            className="btn ghost"
            style={{ marginTop: 10 }}
            disabled={save.isPending}
            onClick={() => void raise(a.insight!.categoryId, a.insight!.suggested)}
          >
            Поднять «{a.insight.name}» до {formatRub(a.insight.suggested)}
          </button>
        )}
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>Доход и расход по периодам</span>
        </div>
        <div className="list" style={{ padding: '10px 14px' }}>
          <div className="bars" role="img" aria-label="Доход и расход по периодам">
            {a.periods.map((p) => (
              <div key={p.key} className="g">
                <div className="pair">
                  <i
                    style={{ height: `${(p.income / max) * 100}%`, background: 'var(--plus)' }}
                    title={`доход ${formatRub(p.income)}`}
                  />
                  <i
                    style={{ height: `${(p.expense / max) * 100}%`, background: 'var(--minus)' }}
                    title={`расход ${formatRub(p.expense)}`}
                  />
                </div>
                {ddmm(p.start)}
                {p.current ? '*' : ''}
              </div>
            ))}
          </div>
          <div className="hint" style={{ textAlign: 'left', marginTop: 6 }}>
            🟢 доход · 🔴 расход · * текущий, ещё идёт
          </div>
        </div>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>Куда ушли деньги · {monthName}</span>
          <b className="num">{formatRub(a.month.expense)}</b>
        </div>
        <div className="list" style={{ padding: '10px 14px' }}>
          {a.month.categories.length === 0 && <div className="empty">В этом месяце трат нет</div>}
          {a.month.categories.slice(0, 8).map((c) => (
            <div key={c.categoryId} className="hbar" title={formatRub(c.amount)}>
              <span>
                {c.icon} {c.name}
              </span>
              <span className="track">
                <i style={{ width: `${(c.amount / top) * 100}%` }} />
              </span>
              <span className="num" style={{ textAlign: 'right' }}>
                {pct(c.amount / base)}
              </span>
            </div>
          ))}
          <div className="hint" style={{ textAlign: 'left' }}>
            {a.month.income ? 'доля от дохода месяца' : 'доля от расходов месяца'}
          </div>
        </div>
      </section>

      <section className="sec">
        <Link className="btn ghost" to="/reports">
          📈 Отчёт за месяц, квартал или год
        </Link>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>Привычки</span>
        </div>
        <div className="list">
          <Habit
            icon="🛟"
            title="Норма сбережений"
            sub="цель — 10% дохода"
            value={a.habits.savingsRate === null ? '—' : pct(a.habits.savingsRate)}
          />
          <Habit
            icon="🔥"
            title="Серия записей"
            sub="дней подряд"
            value={String(a.habits.streak)}
          />
          <Habit
            icon="🎯"
            title="Точность плана"
            sub="строки прошлого периода в пределах плана"
            value={a.habits.planAccuracy === null ? '—' : pct(a.habits.planAccuracy)}
          />
          <Habit
            icon="⚖️"
            title="Неучтённое при сверке"
            sub="в среднем за сверку"
            value={a.habits.unaccounted === null ? '—' : formatRub(a.habits.unaccounted)}
          />
        </div>
      </section>
    </>
  );
}

function Habit({
  icon,
  title,
  sub,
  value,
}: {
  icon: string;
  title: string;
  sub: string;
  value: string;
}) {
  return (
    <div className="li">
      <span className="ico">{icon}</span>
      <span className="t">
        {title}
        <small>{sub}</small>
      </span>
      <span className="v num">{value}</span>
    </div>
  );
}
