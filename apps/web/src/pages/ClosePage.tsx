import type { AccountDto, ClosePreview, StatementPreview } from '@ostatok/shared';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  useAccountActions,
  useCatalog,
  useClosePeriod,
  useClosePreview,
  useTransactions,
} from '../api/hooks';
import { api } from '../api/client';
import { usePeriodParam } from '../components/PeriodBar';
import { useShell } from '../components/Shell';
import { ddmm, formatRub, parseRub } from '../lib/format';

type Method = 'manual' | 'operations' | 'statement' | 'skip';
type StmtLine = StatementPreview['lines'][number];
interface StmtPick {
  add: boolean;
  categoryId: string | null;
  articleId: string | null;
  incomeTypeId: string | null;
}
interface AccState {
  method: Method | null;
  actual: string;
  /** Операции, которых нет в банке (удалим). */
  missing: Set<string>;
  /** Выписка: строки, которых нет в учёте, и что с ними делать. */
  stmt: StmtLine[] | null;
  picks: Record<number, StmtPick>;
  resolve: 'adjust' | 'later';
  categoryId: string | null;
  incomeTypeId: string | null;
}

const METHODS: { id: Method; icon: string; label: string; hint: string }[] = [
  { id: 'manual', icon: '✍️', label: 'Ввести баланс', hint: 'посмотреть в банке и ввести' },
  { id: 'operations', icon: '☑️', label: 'Проверить операции', hint: 'отметить, что есть в банке' },
  { id: 'statement', icon: '📎', label: 'Выписка', hint: 'PDF или CSV из банка' },
  { id: 'skip', icon: '⏭', label: 'Пропустить', hint: 'сверю в следующий раз' },
];
const STEP_TITLES = ['Итоги', 'Сверка', 'Расхождения', 'Перенос', 'Готово'];

const lineKey = (u: { categoryId: string; articleId: string | null }) =>
  `${u.categoryId}/${u.articleId ?? ''}`;

/** Закрытие периода: сверка счетов → расхождения → перенос → итог и подушка. */
export function ClosePage() {
  const { budgetId, toast } = useShell();
  const [key] = usePeriodParam();
  const preview = useClosePreview(budgetId, key);
  const p = preview.data;

  if (preview.isPending) return <div className="empty">🦔 Готовлю итоги…</div>;
  if (!p) return <div className="empty">Не удалось загрузить период</div>;
  if (p.closed) {
    return (
      <div className="center" style={{ padding: '60px 20px' }}>
        <div className="mascot" style={{ margin: '0 auto 16px' }}>
          🦔
        </div>
        <h2 style={{ margin: '0 0 8px' }}>
          Период {ddmm(p.period.start)} – {ddmm(p.period.end)} закрыт
        </h2>
        <p className="muted">
          Перенесено {formatRub(p.closed.carried)}
          {p.closed.saved > 0 && ` · в подушку ${formatRub(p.closed.saved)}`}
        </p>
        <Link className="btn" to="/" style={{ textDecoration: 'none', marginTop: 20 }}>
          На главную
        </Link>
      </div>
    );
  }
  return <CloseWizard key={p.period.key} p={p} budgetId={budgetId} toast={toast} />;
}

function CloseWizard({
  p,
  budgetId,
  toast,
}: {
  p: ClosePreview;
  budgetId: string;
  toast: (t: string) => void;
}) {
  const navigate = useNavigate();
  const catalog = useCatalog(budgetId);
  const actions = useAccountActions(budgetId);
  const close = useClosePeriod(budgetId, p.period.key);
  const txs = useTransactions(budgetId, p.period.start, p.period.end);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [acc, setAcc] = useState<Record<string, AccState>>({});
  const [carry, setCarry] = useState<Set<string>>(
    () => new Set(p.unpaid.filter((u) => u.carryOver).map(lineKey)),
  );
  const [save, setSave] = useState(0);

  // Подставляем «Прочее» / «Другое», только если такие есть; иначе пусть выберет сам.
  const fallbackCategory = catalog.data?.categories.find((c) => c.name === 'Прочее')?.id ?? null;
  const fallbackIncome = catalog.data?.incomeTypes.find((t) => t.name === 'Другое')?.id ?? null;
  useEffect(() => {
    setAcc((prev) => {
      const next = { ...prev };
      for (const a of p.accounts) {
        next[a.id] ??= {
          method: null,
          actual: '',
          missing: new Set(),
          stmt: null,
          picks: {},
          resolve: 'adjust',
          categoryId: fallbackCategory,
          incomeTypeId: fallbackIncome,
        };
      }
      return next;
    });
  }, [p.accounts, fallbackCategory, fallbackIncome]);

  const set = (id: string, patch: Partial<AccState>) =>
    setAcc((s) => ({ ...s, [id]: { ...s[id]!, ...patch } }));

  const opsOf = (a: AccountDto) =>
    (txs.data ?? []).filter((t) => t.accountId === a.id && !t.transferId);

  /** Разница по счёту: для «ввести баланс» — банк минус учёт; для операций — сумма удаляемых. */
  const diff = (a: AccountDto): number | null => {
    const s = acc[a.id];
    if (!s?.method || s.method === 'skip') return null;
    if (s.method === 'manual') {
      const v = parseRub(s.actual);
      return v === null ? null : v - a.balance;
    }
    if (s.method === 'statement') {
      if (!s.stmt) return null;
      // Строки из выписки, которые добавим, двигают деньги так же, как в банке
      return s.stmt.reduce((sum, l, i) => sum + (s.picks[i]?.add ? l.amount : 0), 0);
    }
    return -opsOf(a)
      .filter((t) => s.missing.has(t.id))
      .reduce((sum, t) => sum + t.amount, 0);
  };

  async function uploadStatement(a: AccountDto, files: FileList | null) {
    if (!files?.length) return;
    const form = new FormData();
    form.append('accountId', a.id);
    for (const f of files) form.append('files', f);
    try {
      const res = await api<StatementPreview>(`/budgets/${budgetId}/statements/preview`, {
        method: 'POST',
        body: form,
      });
      const fresh = res.lines.filter((l) => l.status !== 'exists' && l.accountId === a.id);
      set(a.id, {
        stmt: fresh,
        picks: Object.fromEntries(
          fresh.map((l, i) => [
            i,
            {
              // Переводы между своими счетами узнаны по договору — добавляем сразу
              add: l.amount < 0 || l.status === 'transfer',
              categoryId: l.categoryId,
              articleId: l.articleId,
              incomeTypeId: null,
            },
          ]),
        ),
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Не получилось прочитать выписку');
    }
  }
  const diffs = p.accounts.filter((a) => acc[a.id]?.method === 'manual' && (diff(a) ?? 0) !== 0);

  const carried = p.unpaid.filter((u) => carry.has(lineKey(u))).reduce((s, u) => s + u.amount, 0);
  const moneyAfter =
    p.money +
    p.accounts
      .filter((a) => a.includeInRemainder)
      .reduce((s, a) => {
        const st = acc[a.id];
        const d = diff(a) ?? 0;
        if (st?.method === 'manual' && st.resolve === 'adjust') return s + d;
        if (st?.method === 'operations' || st?.method === 'statement') return s + d;
        return s;
      }, 0);
  const free = moneyAfter - carried;
  const savings = p.accounts.find((a) => a.type === 'savings' && !a.includeInRemainder);
  const main = p.accounts.find((a) => a.includeInRemainder);

  const steps = useMemo(
    () => [0, 1, ...(diffs.length ? [2] : []), ...(p.unpaid.length ? [3] : []), 4],
    [diffs.length, p.unpaid.length],
  );
  const current = steps[step] ?? 4;
  const canNext =
    current === 1
      ? p.accounts.every((a) => {
          const s = acc[a.id];
          if (!s?.method) return false;
          if (s.method === 'manual') return parseRub(s.actual) !== null;
          if (s.method === 'statement')
            return (
              s.stmt !== null &&
              s.stmt.every((l, i) => {
                const pick = s.picks[i];
                return (
                  !pick?.add ||
                  Boolean(l.transferAccountId) ||
                  (l.amount < 0 ? pick.categoryId : pick.incomeTypeId)
                );
              })
            );
          return true;
        })
      : current === 2
        ? diffs.every((a) => {
            const s = acc[a.id]!;
            if (s.resolve === 'later') return true;
            return (diff(a) ?? 0) < 0 ? Boolean(s.categoryId) : Boolean(s.incomeTypeId);
          })
        : true;

  async function finish() {
    setBusy(true);
    try {
      for (const a of p.accounts) {
        const s = acc[a.id]!;
        if (s.method === 'statement' && s.stmt) {
          const lines = s.stmt
            .map((l, i) => ({ l, pick: s.picks[i]! }))
            .filter(({ pick }) => pick.add)
            .map(({ l, pick }) => ({
              date: l.date,
              amount: l.amount,
              accountId: a.id,
              comment: l.description || null,
              transferAccountId: l.transferAccountId,
              categoryId: !l.transferAccountId && l.amount < 0 ? pick.categoryId : null,
              articleId: !l.transferAccountId && l.amount < 0 ? pick.articleId : null,
              incomeTypeId: !l.transferAccountId && l.amount > 0 ? pick.incomeTypeId : null,
              remember: false,
            }));
          if (lines.length)
            await api(`/budgets/${budgetId}/statements/apply`, { method: 'POST', body: { lines } });
        }
        if (s.method === 'operations') {
          for (const id of s.missing) {
            await api(`/budgets/${budgetId}/transactions/${id}`, { method: 'DELETE' });
          }
        }
        const d = diff(a) ?? 0;
        await actions.reconcile.mutateAsync({
          accountId: a.id,
          method: s.method!,
          periodKey: p.period.key,
          ...(s.method === 'manual' ? { actual: parseRub(s.actual)! } : {}),
          ...(s.method === 'manual' && d !== 0 && s.resolve === 'adjust'
            ? {
                adjustment:
                  d < 0 ? { categoryId: s.categoryId! } : { incomeTypeId: s.incomeTypeId! },
              }
            : {}),
        });
      }
      await close.mutateAsync({
        carry: p.unpaid
          .filter((u) => carry.has(lineKey(u)))
          .map((u) => ({ categoryId: u.categoryId, articleId: u.articleId })),
        ...(save > 0 && savings && main
          ? { save: { fromAccountId: main.id, toAccountId: savings.id, amount: save } }
          : {}),
      });
      toast(save > 0 ? `Период закрыт · в подушку ${formatRub(save)} 🛟` : 'Период закрыт ✓');
      navigate('/');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Не получилось закрыть');
      setBusy(false);
    }
  }

  const ask = (text: string, mascot = '🦔') => (
    <div className="ask">
      <div className="mascot">{mascot}</div>
      <div className="bubble">{text}</div>
    </div>
  );
  const diffView = (d: number | null) =>
    d === null ? (
      <span className="muted">—</span>
    ) : d === 0 ? (
      <b className="pos">✓ сходится</b>
    ) : (
      <b className={`num ${d < 0 ? 'neg' : ''}`} style={d > 0 ? { color: 'var(--accent-d)' } : {}}>
        {d > 0 ? '+' : ''}
        {formatRub(d)}
      </b>
    );

  return (
    <div className="screen" style={{ minHeight: 'auto', paddingBottom: 120 }}>
      <div className="top">
        <button className="close" onClick={() => navigate(-1)} aria-label="Закрыть">
          ✕
        </button>
        <div className="progress">
          <i style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
        </div>
      </div>
      <div className="muted center" style={{ fontSize: 13, marginTop: 8 }}>
        {STEP_TITLES[current]} · {ddmm(p.period.start)} – {ddmm(p.period.end)}
      </div>

      <div className="step" key={current}>
        {current === 0 && (
          <>
            {ask('Подведём итоги периода — займёт пару минут.')}
            <div className="card plan-sum num">
              <span>💰 Доходы</span>
              <b>{formatRub(p.income)}</b>
              <span>🧾 Расходы</span>
              <b>{formatRub(p.expense)}</b>
              <span className="tot">Итог периода</span>
              <span className={`tot ${p.income - p.expense < 0 ? 'neg' : 'pos'}`}>
                {p.income - p.expense > 0 ? '+' : ''}
                {formatRub(p.income - p.expense)}
              </span>
            </div>
            <div className="list" style={{ marginTop: 14 }}>
              <div className="li">☑️ Сверить счета · {p.accounts.length}</div>
              <div className="li">↩ Решить, что перенести · {p.unpaid.length}</div>
              <div className="li">🏁 Посмотреть, сколько свободно</div>
            </div>
          </>
        )}

        {current === 1 && (
          <>
            {ask('Сверим счета: так «Деньги сейчас» не разойдутся с банком.')}
            {p.accounts.map((a) => {
              const s = acc[a.id];
              if (!s) return null;
              return (
                <div key={a.id} className="card" style={{ marginBottom: 12, padding: 14 }}>
                  <div className="row" style={{ marginBottom: 10 }}>
                    <span>
                      {a.name}
                      <small className="muted num" style={{ display: 'block', fontSize: 12 }}>
                        по учёту {formatRub(a.balance)}
                      </small>
                    </span>
                    {diffView(diff(a))}
                  </div>
                  <div className="chips" style={{ margin: 0 }}>
                    {METHODS.map((m) => (
                      <button
                        key={m.id}
                        className={`chip${s.method === m.id ? ' on' : ''}`}
                        onClick={() => set(a.id, { method: m.id })}
                        style={{ fontSize: 13 }}
                      >
                        {m.icon} {m.label}
                      </button>
                    ))}
                  </div>
                  {s.method === 'manual' && (
                    <div className="row" style={{ marginTop: 10 }}>
                      <span className="muted" style={{ fontSize: 14 }}>
                        Сейчас в банке
                      </span>
                      <input
                        className="pin num"
                        inputMode="decimal"
                        placeholder="0"
                        autoFocus
                        value={s.actual}
                        onChange={(e) => set(a.id, { actual: e.target.value })}
                      />
                    </div>
                  )}
                  {s.method === 'statement' && (
                    <div style={{ marginTop: 8 }}>
                      <label className="drop" style={{ margin: '0 0 8px', padding: 10 }}>
                        📎 {s.stmt ? 'Другой файл' : 'Загрузить выписку PDF или CSV'}
                        <input
                          type="file"
                          multiple
                          accept=".csv,text/csv,.pdf,application/pdf"
                          onChange={(e) => {
                            void uploadStatement(a, e.target.files);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {s.stmt?.length === 0 && (
                        <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                          ✓ Все операции из выписки уже записаны
                        </p>
                      )}
                      {s.stmt && s.stmt.length > 0 && (
                        <p className="muted" style={{ fontSize: 13, margin: '0 0 4px' }}>
                          Этого нет в учёте — отметь, что добавить:
                        </p>
                      )}
                      {s.stmt?.map((l, i) => {
                        const pick = s.picks[i]!;
                        const setPick = (patch: Partial<StmtPick>) =>
                          set(a.id, { picks: { ...s.picks, [i]: { ...pick, ...patch } } });
                        return (
                          <div
                            key={i}
                            style={{ borderTop: '2px solid var(--line)', padding: '8px 0' }}
                          >
                            <label className="ck" style={{ borderTop: 0, padding: 0 }}>
                              <input
                                type="checkbox"
                                checked={pick.add}
                                onChange={() => setPick({ add: !pick.add })}
                              />
                              <span className="t">
                                {l.description || 'Без описания'}
                                <small>{ddmm(l.date)}</small>
                              </span>
                              <span className={`num ${l.amount > 0 ? 'pos' : ''}`}>
                                {formatRub(l.amount)}
                              </span>
                            </label>
                            {pick.add && l.transferAccountId && (
                              <p className="muted" style={{ fontSize: 12, margin: '4px 0 0 30px' }}>
                                ↔ перевод между своими счетами
                              </p>
                            )}
                            {pick.add && !l.transferAccountId && (
                              <div className="chips scroll" style={{ margin: '6px -14px 0' }}>
                                {l.amount < 0
                                  ? catalog.data?.categories.map((c) => (
                                      <button
                                        key={c.id}
                                        className={`chip${pick.categoryId === c.id ? ' on' : ''}`}
                                        onClick={() =>
                                          setPick({ categoryId: c.id, articleId: null })
                                        }
                                      >
                                        {c.icon} {c.name}
                                      </button>
                                    ))
                                  : catalog.data?.incomeTypes.map((t) => (
                                      <button
                                        key={t.id}
                                        className={`chip${pick.incomeTypeId === t.id ? ' on' : ''}`}
                                        onClick={() => setPick({ incomeTypeId: t.id })}
                                      >
                                        {t.name}
                                      </button>
                                    ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {s.method === 'operations' && (
                    <div style={{ marginTop: 8 }}>
                      {opsOf(a).length === 0 ? (
                        <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                          Операций по счёту за период нет
                        </p>
                      ) : (
                        <>
                          <p className="muted" style={{ fontSize: 13, margin: '0 0 4px' }}>
                            Сними галочку с того, чего нет в банке, — удалим:
                          </p>
                          {opsOf(a).map((t) => {
                            const cat = catalog.data?.categories.find((c) => c.id === t.categoryId);
                            const inc = catalog.data?.incomeTypes.find(
                              (x) => x.id === t.incomeTypeId,
                            );
                            const seen = !s.missing.has(t.id);
                            return (
                              <label key={t.id} className="ck">
                                <input
                                  type="checkbox"
                                  checked={seen}
                                  onChange={() => {
                                    const m = new Set(s.missing);
                                    if (seen) m.add(t.id);
                                    else m.delete(t.id);
                                    set(a.id, { missing: m });
                                  }}
                                />
                                <span className="t">
                                  {cat?.name ?? inc?.name ?? 'Операция'}
                                  <small>
                                    {ddmm(t.date)}
                                    {t.comment ? ` · ${t.comment}` : ''}
                                    {seen ? '' : ' · удалим'}
                                  </small>
                                </span>
                                <span className="num">{formatRub(t.amount)}</span>
                              </label>
                            );
                          })}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}

        {current === 2 && (
          <>
            {ask('Есть расхождения. Обычно это незаписанные траты — что с ними сделать?', '🤔')}
            {diffs.map((a) => {
              const s = acc[a.id]!;
              const d = diff(a)!;
              return (
                <div key={a.id} className="card" style={{ marginBottom: 12, padding: 14 }}>
                  <div className="row" style={{ marginBottom: 10 }}>
                    <span>
                      {a.name}
                      <small className="muted" style={{ display: 'block', fontSize: 12 }}>
                        {d < 0 ? 'похоже, не записаны траты' : 'похоже, не записан доход'}
                      </small>
                    </span>
                    {diffView(d)}
                  </div>
                  <div className="chips" style={{ margin: 0 }}>
                    <button
                      className={`chip${s.resolve === 'adjust' ? ' on' : ''}`}
                      onClick={() => set(a.id, { resolve: 'adjust' })}
                    >
                      ⚖️ Записать корректировку
                    </button>
                    <button
                      className={`chip${s.resolve === 'later' ? ' on' : ''}`}
                      onClick={() => set(a.id, { resolve: 'later' })}
                    >
                      🔍 Разберусь позже
                    </button>
                  </div>
                  {s.resolve === 'adjust' && (
                    <div className="chips scroll">
                      {d < 0
                        ? catalog.data?.categories.map((c) => (
                            <button
                              key={c.id}
                              className={`chip${s.categoryId === c.id ? ' on' : ''}`}
                              onClick={() => set(a.id, { categoryId: c.id })}
                            >
                              {c.icon} {c.name}
                            </button>
                          ))
                        : catalog.data?.incomeTypes.map((t) => (
                            <button
                              key={t.id}
                              className={`chip${s.incomeTypeId === t.id ? ' on' : ''}`}
                              onClick={() => set(a.id, { incomeTypeId: t.id })}
                            >
                              {t.name}
                            </button>
                          ))}
                    </div>
                  )}
                  {Math.abs(d) < 5_000 && (
                    <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
                      Меньше 50&nbsp;₽ — можно смело списать.
                    </p>
                  )}
                </div>
              );
            })}
          </>
        )}

        {current === 3 && (
          <>
            {ask('Это осталось неоплаченным. Что перенесём в следующий период?')}
            <div className="list">
              {p.unpaid.map((u) => {
                const k = lineKey(u);
                return (
                  <label key={k} className="ck" style={{ padding: '12px 14px' }}>
                    <input
                      type="checkbox"
                      checked={carry.has(k)}
                      onChange={() => {
                        const next = new Set(carry);
                        if (next.has(k)) next.delete(k);
                        else next.add(k);
                        setCarry(next);
                      }}
                    />
                    <span className="t">
                      {u.icon} {u.name}
                      <small>
                        {u.carryOver ? 'обязательный платёж' : 'не перенесём — это экономия'}
                      </small>
                    </span>
                    <b className="num">{formatRub(u.amount)}</b>
                  </label>
                );
              })}
            </div>
            <p className="muted num" style={{ textAlign: 'right', fontSize: 14 }}>
              перенесём {formatRub(carried)}
            </p>
          </>
        )}

        {current === 4 && (
          <>
            {ask(
              free >= 0
                ? 'Готово! Вот с чем начинаешь новый период 🎉'
                : 'Период в минус — бывает. Перенос учтём в новом плане 💪',
              free >= 0 ? '🦔' : '🫂',
            )}
            <div className="card plan-sum num">
              <span>На счетах</span>
              <b>{formatRub(moneyAfter)}</b>
              <span>↩ Перенос</span>
              <b>{carried ? `−${formatRub(carried)}` : formatRub(0)}</b>
              <span className="tot">Свободно в новом</span>
              <span className={`tot ${free < 0 ? 'neg' : 'pos'}`}>{formatRub(free - save)}</span>
            </div>
            {free > 0 && savings && main && (
              <section style={{ marginTop: 16 }}>
                <div className="sec-h">
                  <span>🛟 Отложить на «{savings.name}»?</span>
                </div>
                <div className="chips">
                  {[...new Set([0, Math.min(100_000, free), Math.round(free / 200) * 100, free])]
                    .filter((v) => v >= 0)
                    .map((v) => (
                      <button
                        key={v}
                        className={`chip num${save === v ? ' on' : ''}`}
                        onClick={() => setSave(v)}
                      >
                        {v === 0
                          ? 'Не сейчас'
                          : v === free
                            ? `Всё · ${formatRub(v)}`
                            : formatRub(v)}
                      </button>
                    ))}
                </div>
              </section>
            )}
            {free > 0 && !savings && (
              <p className="muted center" style={{ fontSize: 13 }}>
                Заведи накопительный счёт — и я предложу откладывать свободное в подушку.
              </p>
            )}
          </>
        )}
      </div>

      <div className="savebar">
        {!canNext && current === 1 && (
          <p className="muted center" style={{ fontSize: 13, margin: '0 0 8px' }}>
            Выбери способ для каждого счёта и категорию для отмеченных строк выписки
          </p>
        )}
        <button
          className="btn"
          disabled={!canNext || busy}
          onClick={() => (current === 4 ? void finish() : setStep(step + 1))}
        >
          {busy
            ? 'Закрываю…'
            : current === 0
              ? 'Начнём'
              : current === 4
                ? 'Закрыть период'
                : 'Дальше'}
        </button>
      </div>
    </div>
  );
}
