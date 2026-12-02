import type {
  AnalyticsResponse,
  CatalogResponse,
  CategoriesResponse,
  GoalDto,
  GoalKind,
} from '@ostatok/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../api/client';
import { useAccounts, useCatalog, useGoalActions, useGoals, useSchedule } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { formatRub, localToday, parseRub } from '../lib/format';
import { periodsUntil } from '../lib/schedule';

const KINDS: { id: GoalKind; label: string; hint: string; example: string }[] = [
  { id: 'goal', label: '🎯 Цель', hint: 'Накопить сумму к сроку', example: 'Отпуск' },
  {
    id: 'jar',
    label: '🫙 Копилка',
    hint: 'Откладывать понемногу на регулярную трату — ТО, поездки, подарки',
    example: 'Обслуживание авто',
  },
  {
    id: 'debt',
    label: '🤝 Долг',
    hint: 'Сколько осталось вернуть и по сколько платить',
    example: 'Рассрочка',
  },
];
const CREATED: Record<GoalKind, string> = {
  goal: 'Цель создана 🎯',
  jar: 'Копилка создана 🫙',
  debt: 'Долг добавлен 🤝',
};
const ICONS = ['🛟', '🎯', '✈️', '🔧', '🎁', '🏖', '💻', '🚗', '🏠', '🤝', '💳'];

/** Выбор строки плана: категория и необязательная статья. */
function LinePicker({
  catalog,
  categoryId,
  articleId,
  onChange,
}: {
  catalog: CatalogResponse;
  categoryId: string | null;
  articleId: string | null;
  onChange: (categoryId: string | null, articleId: string | null) => void;
}) {
  const { budgetId, toast } = useShell();
  const qc = useQueryClient();
  const [adding, setAdding] = useState<'category' | 'article' | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const cat = catalog.categories.find((c) => c.id === categoryId);

  async function create() {
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    try {
      const res = await api<CategoriesResponse>(
        adding === 'category'
          ? `/budgets/${budgetId}/categories`
          : `/budgets/${budgetId}/categories/${cat!.id}/articles`,
        { method: 'POST', body: adding === 'category' ? { name: n, icon: '🎯' } : { name: n } },
      );
      await qc.invalidateQueries({ queryKey: ['budgets', budgetId] });
      const live = res.categories.filter((c) => !c.archived);
      if (adding === 'category') {
        const c = [...live].reverse().find((x) => x.name === n);
        if (c) onChange(c.id, null);
      } else {
        const c = live.find((x) => x.id === cat!.id);
        const ar = c?.articles.find((x) => x.name === n && !x.archived);
        if (ar) onChange(cat!.id, ar.id);
      }
      setAdding(null);
      setName('');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Не получилось создать');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="chips scroll">
        {catalog.categories.map((c) => (
          <button
            key={c.id}
            className={`chip${c.id === categoryId ? ' on' : ''}`}
            onClick={() => onChange(c.id, null)}
          >
            {c.icon} {c.name}
          </button>
        ))}
        <button className="chip" onClick={() => setAdding('category')}>
          ＋ категория
        </button>
      </div>
      {cat && (
        <div className="chips scroll">
          {cat.articles.map((a) => (
            <button
              key={a.id}
              className={`chip${a.id === articleId ? ' on' : ''}`}
              onClick={() => onChange(cat.id, a.id === articleId ? null : a.id)}
            >
              {a.name}
            </button>
          ))}
          <button className="chip" onClick={() => setAdding('article')}>
            ＋ статья в «{cat.name}»
          </button>
        </div>
      )}
      {adding && (
        <form
          style={{ display: 'flex', gap: 8, marginTop: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input
            className="input"
            autoFocus
            placeholder={adding === 'category' ? 'Новая категория' : 'Новая статья'}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            className="btn"
            style={{ width: 'auto', padding: '0 16px' }}
            disabled={!name.trim() || busy}
          >
            ОК
          </button>
          <button
            type="button"
            className="btn ghost"
            style={{ width: 'auto', padding: '0 14px' }}
            onClick={() => {
              setAdding(null);
              setName('');
            }}
          >
            ✕
          </button>
        </form>
      )}
    </>
  );
}

export function GoalEditPage() {
  const { id } = useParams();
  const { budgetId } = useShell();
  const goals = useGoals(budgetId);
  const catalog = useCatalog(budgetId);
  if (!catalog.data || (id && !goals.data)) return <div className="empty">🦔 Загружаю…</div>;
  const goal = id ? goals.data?.find((g) => g.id === id) : undefined;
  if (id && !goal) return <div className="empty">Цель не найдена</div>;
  return <GoalForm key={id ?? 'new'} goal={goal} catalog={catalog.data} />;
}

function GoalForm({ goal, catalog }: { goal?: GoalDto; catalog: CatalogResponse }) {
  const { budgetId, toast } = useShell();
  const navigate = useNavigate();
  const accounts = useAccounts(budgetId);
  const schedule = useSchedule(budgetId);
  // Средние расходы прошлых периодов → «подушка на 3 месяца»
  const analytics = useQuery({
    queryKey: ['budgets', budgetId, 'analytics'] as const,
    queryFn: () => api<AnalyticsResponse>(`/budgets/${budgetId}/analytics?periods=6`),
  });
  const { save, archive } = useGoalActions(budgetId);
  const savingsAccounts = (accounts.data ?? []).filter((a) => !a.archived && a.type === 'savings');

  const [kind, setKind] = useState<GoalKind>(goal?.kind ?? 'goal');
  const [name, setName] = useState(goal?.name ?? '');
  const [icon, setIcon] = useState(goal?.icon ?? '🎯');
  const [target, setTarget] = useState(goal?.target ? String(goal.target / 100) : '');
  const [deadline, setDeadline] = useState(goal?.deadline ?? '');
  // Счета приходят позже формы, поэтому выбор по умолчанию вычисляем, а не кладём в state.
  const [whereChoice, setWhere] = useState<'account' | 'line' | null>(
    goal ? (goal.accountId ? 'account' : 'line') : null,
  );
  const [accountChoice, setAccountId] = useState<string | null>(goal?.accountId ?? null);
  const [line, setLine] = useState({ c: goal?.categoryId ?? null, a: goal?.articleId ?? null });
  const [spend, setSpend] = useState({
    c: goal?.spendCategoryId ?? null,
    a: goal?.spendArticleId ?? null,
  });
  const [error, setError] = useState<string | null>(null);

  const where = whereChoice ?? (kind === 'goal' && savingsAccounts.length ? 'account' : 'line');
  const accountId = accountChoice ?? savingsAccounts[0]?.id ?? null;
  const meta = KINDS.find((k) => k.id === kind)!;
  const past = analytics.data?.periods.filter((p) => !p.current && p.expense > 0) ?? [];
  const perMonth = schedule.data?.versions.at(-1)?.schedule.kind === 'semiMonthly' ? 2 : 1;
  const avgPeriod = past.length ? past.reduce((a, p) => a + p.expense, 0) / past.length : 0;
  // вверх до тысячи рублей
  const cushion = Math.ceil((avgPeriod * perMonth * 3) / 100_000) * 100_000;
  const sum = target ? parseRub(target) : null;
  const today = localToday();
  const n = deadline && schedule.data ? periodsUntil(schedule.data, today, deadline) : 0;
  const already = goal?.saved ?? 0;
  const perPeriod =
    sum && n ? Math.ceil((sum - (kind === 'debt' ? 0 : already)) / n / 100) * 100 : 0;
  const useAccount = kind !== 'debt' && where === 'account' && Boolean(accountId);

  async function submit() {
    setError(null);
    try {
      await save.mutateAsync({
        id: goal?.id,
        kind,
        name: name.trim() || meta.example,
        icon,
        target: sum && sum > 0 ? sum : null,
        deadline: deadline || null,
        accountId: useAccount ? accountId : null,
        categoryId: useAccount ? null : line.c,
        articleId: useAccount ? null : line.a,
        spendCategoryId: kind === 'jar' ? spend.c : null,
        spendArticleId: kind === 'jar' ? spend.a : null,
      });
      toast(goal ? 'Сохранено' : CREATED[kind]);
      navigate('/goals');
    } catch (e) {
      const msg =
        e instanceof ApiError ? (e.body.issues?.[0]?.message ?? e.message) : 'Не получилось';
      setError(msg);
    }
  }

  return (
    <>
      <BackTitle to="/goals">{goal ? goal.name : 'Новая цель'}</BackTitle>
      <section className="sec">
        <div className="field">
          <span>Что это</span>
          <div className="chips" style={{ margin: 0 }}>
            {KINDS.map((k) => (
              <button
                key={k.id}
                className={`chip${k.id === kind ? ' on' : ''}`}
                onClick={() => setKind(k.id)}
              >
                {k.label}
              </button>
            ))}
          </div>
          <p className="muted" style={{ fontSize: 13, margin: '6px 4px 0' }}>
            {meta.hint}
          </p>
        </div>

        <label className="field">
          <span>Название</span>
          <input
            className="input"
            placeholder={meta.example}
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <div className="field">
          <span>Иконка</span>
          <div className="chips" style={{ margin: 0 }}>
            {ICONS.map((i) => (
              <button
                key={i}
                className={`chip${i === icon ? ' on' : ''}`}
                onClick={() => setIcon(i)}
              >
                {i}
              </button>
            ))}
          </div>
        </div>

        {kind === 'goal' && cushion > 0 && (
          <div className="note" style={{ margin: '0 0 14px' }}>
            <span style={{ fontSize: 22 }}>🛟</span>
            <span style={{ flex: 1, fontSize: 13 }}>
              Подушка обычно — 3 месяца расходов: у тебя это ≈ {formatRub(cushion)}
            </span>
            <button
              className="chip"
              onClick={() => setTarget(String(cushion / 100))}
              style={{ whiteSpace: 'nowrap' }}
            >
              взять
            </button>
          </div>
        )}
        <label className="field">
          <span>{kind === 'debt' ? 'Осталось вернуть' : 'Сколько нужно'}</span>
          <input
            className="input num"
            inputMode="decimal"
            placeholder={kind === 'jar' ? 'необязательно' : '0 ₽'}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
        </label>

        <label className="field">
          <span>{kind === 'debt' ? 'Закрыть до' : 'К какому сроку'}</span>
          <input
            className="input"
            type="date"
            min={today}
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
          />
        </label>

        {kind !== 'debt' && savingsAccounts.length > 0 && (
          <div className="field">
            <span>Где копится</span>
            <div className="seg">
              <button
                className={where === 'account' ? 'on' : ''}
                onClick={() => setWhere('account')}
              >
                На счёте
              </button>
              <button className={where === 'line' ? 'on' : ''} onClick={() => setWhere('line')}>
                Взносы по плану
              </button>
            </div>
          </div>
        )}

        {kind !== 'debt' && where === 'account' && savingsAccounts.length > 0 ? (
          <div className="chips">
            {savingsAccounts.map((a) => (
              <button
                key={a.id}
                className={`chip${a.id === accountId ? ' on' : ''}`}
                onClick={() => setAccountId(a.id)}
              >
                🏦 {a.name} · {formatRub(a.balance)}
              </button>
            ))}
          </div>
        ) : (
          <div className="field">
            <span>
              {kind === 'debt'
                ? 'Строка плана, куда пишешь платежи'
                : 'Строка плана, куда пишешь взносы'}
            </span>
            <LinePicker
              catalog={catalog}
              categoryId={line.c}
              articleId={line.a}
              onChange={(c, a) => setLine({ c, a })}
            />
          </div>
        )}

        {kind === 'jar' && (
          <div className="field">
            <span>На что тратится (необязательно)</span>
            <LinePicker
              catalog={catalog}
              categoryId={spend.c}
              articleId={spend.a}
              onChange={(c, a) => setSpend({ c, a })}
            />
          </div>
        )}

        <div className="preview num" style={{ marginBottom: 14 }}>
          {sum && n ? (
            <>
              ≈ <b>{formatRub(Math.max(perPeriod, 0))}</b> за период · {n} периодов
              <br />
              <small>добавь эту сумму в план — и цель будет копиться сама</small>
            </>
          ) : (
            <span className="muted">Введи сумму и срок — посчитаю, сколько откладывать</span>
          )}
        </div>

        {error && <p className="error center">{error}</p>}
        <button className="btn" onClick={() => void submit()} disabled={save.isPending}>
          {goal ? 'Сохранить' : 'Создать'}
        </button>
        {goal && (
          <button
            className="btn danger"
            style={{ marginTop: 12 }}
            onClick={() =>
              archive.mutateAsync(goal.id).then(() => {
                toast('Убрано в архив');
                navigate('/goals');
              })
            }
          >
            В архив
          </button>
        )}
      </section>
    </>
  );
}
