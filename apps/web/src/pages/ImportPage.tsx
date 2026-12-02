import type { AccountDto, CatalogResponse, StatementPreview } from '@ostatok/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import { useAccounts, useCatalog, useSummary } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { ddmm, formatRub, localToday, plural } from '../lib/format';

type Line = StatementPreview['lines'][number];
/** Ответ на группу «один получатель». */
interface Choice {
  kind: 'category' | 'income' | 'account' | 'skip' | null;
  categoryId: string | null;
  articleId: string | null;
  incomeTypeId: string | null;
  accountId: string | null;
  remember: boolean;
  /** Индексы строк, которые человек убрал из группы. */
  excluded: number[];
}
interface Group {
  key: string;
  sign: 1 | -1;
  title: string;
  lines: { line: Line; index: number }[];
  total: number;
  counterRef: string | null;
  /** «Перевод себе», «на договор…» — скорее всего свой счёт. */
  looksOwn: boolean;
}

const OWN =
  /перевод себе|внутренний перевод|между своими|с договора|на договор|пополнение с карты/i;
const ICON: Record<string, string> = { card: '💳', cash: '💵', savings: '🏦', credit: '💳' };

/**
 * Импорт выписок: несколько файлов сразу → сервер раскладывает что может
 * (уже записанное, правила, переводы между своими счетами по номеру договора) →
 * остальное — группами «один получатель»: один ответ на группу.
 */
export function ImportPage() {
  const { budgetId, toast } = useShell();
  const accounts = useAccounts(budgetId);
  const catalog = useCatalog(budgetId);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const active = (accounts.data ?? []).filter((a) => !a.archived);
  const defaultAccount = active.find((a) => a.includeInRemainder)?.id ?? active[0]?.id ?? null;

  const [files, setFiles] = useState<File[]>([]);
  const [fileAccounts, setFileAccounts] = useState<(string | null)[]>([]);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<StatementPreview | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [busy, setBusy] = useState(false);
  // Без ответа — «разберу позже»: записать в «Не разобрано», чтобы деньги сошлись
  const [later, setLater] = useState(true);
  // С какой даты брать операции: по умолчанию — с последнего заполненного дня
  // (вдруг что-то в тот день забыли; уже записанное не задвоится), иначе — с начала периода
  const current = useSummary(budgetId, 'current').data?.period;
  const [fromPick, setFromPick] = useState<string | null>(null);
  const lastEntry = preview?.lastEntryDate ?? null;
  const from = fromPick ?? lastEntry ?? current?.start ?? '';
  const inRange = (l: { date: string }) => !from || l.date >= from;
  const [error, setError] = useState<string | null>(null);

  async function analyze(
    list: File[],
    accs: (string | null)[] = fileAccounts,
    r: Record<string, string> = refs,
  ) {
    if (!list.length || !defaultAccount) return;
    setError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append('accountId', defaultAccount);
      form.append('fileAccounts', JSON.stringify(list.map((_, i) => accs[i] ?? null)));
      form.append('refs', JSON.stringify(r));
      for (const f of list) form.append('files', f);
      setPreview(
        await api<StatementPreview>(`/budgets/${budgetId}/statements/preview`, {
          method: 'POST',
          body: form,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не получилось прочитать файл');
    } finally {
      setBusy(false);
    }
  }

  const groups = useMemo<Group[]>(() => {
    if (!preview) return [];
    const m = new Map<string, Group>();
    preview.lines.forEach((line, index) => {
      if (line.status !== 'unknown' || !inRange(line)) return;
      const sign = line.amount < 0 ? -1 : 1;
      const key = `${sign}|${line.group}`;
      const g = m.get(key) ?? {
        key,
        sign,
        title: line.description || 'Без описания',
        lines: [],
        total: 0,
        counterRef: line.counterRef,
        looksOwn: OWN.test(line.description),
      };
      g.lines.push({ line, index });
      g.total += line.amount;
      m.set(key, g);
    });
    return [...m.values()].sort((a, b) => b.lines.length - a.lines.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, from]);

  const choiceOf = (g: Group): Choice =>
    choices[g.key] ?? {
      kind: g.looksOwn && g.sign > 0 && !g.counterRef ? 'skip' : null,
      categoryId: null,
      articleId: null,
      incomeTypeId: null,
      accountId: null,
      remember: g.sign < 0,
      excluded: [],
    };
  const setChoice = (g: Group, patch: Partial<Choice>) =>
    setChoices((c) => ({ ...c, [g.key]: { ...choiceOf(g), ...patch } }));

  /** Ответ «это мой счёт» на договор — переразобрать: сервер свяжет обе половины перевода. */
  function pickOwnAccount(g: Group, accountId: string) {
    setChoice(g, { kind: 'account', accountId });
    if (g.counterRef) {
      const next = { ...refs, [g.counterRef]: accountId };
      setRefs(next);
      void analyze(files, fileAccounts, next);
    }
  }

  // Частые получатели — сразу, разовые — отдельным свёрнутым блоком
  const frequent = groups.filter((g) => g.lines.length > 1 || g.counterRef);
  const singles = groups.filter((g) => g.lines.length === 1 && !g.counterRef);
  const [showSingles, setShowSingles] = useState(false);
  const allLines = preview?.lines ?? [];
  const lines = allLines.filter(inRange);
  const sortedDates = allLines.map((l) => l.date).sort();
  const minDate = sortedDates[0] ?? '';
  const maxDate = sortedDates.at(-1) ?? '';
  const monthStart = `${localToday().slice(0, 8)}01`;
  const count = (s: Line['status']) => lines.filter((l) => l.status === s).length;
  const open = groups.filter((g) => !isComplete(choiceOf(g))).length;

  async function apply() {
    if (!preview) return;
    const out: object[] = [];
    const base = (l: Line) => ({
      date: l.date,
      amount: l.amount,
      accountId: l.accountId,
      comment: l.description || null,
    });
    for (const l of lines) {
      if (l.status === 'transfer') out.push({ ...base(l), transferAccountId: l.transferAccountId });
      if (l.status === 'rule')
        out.push({ ...base(l), categoryId: l.categoryId, articleId: l.articleId });
    }
    for (const g of groups) {
      const c = choiceOf(g);
      if (c.kind === 'skip') continue;
      if (!isComplete(c)) {
        if (later)
          for (const { line, index } of g.lines)
            if (!c.excluded.includes(index)) out.push({ ...base(line), unsorted: true });
        continue;
      }
      for (const { line, index } of g.lines) {
        if (c.excluded.includes(index)) continue;
        if (c.kind === 'account') out.push({ ...base(line), transferAccountId: c.accountId });
        if (c.kind === 'category')
          out.push({
            ...base(line),
            categoryId: c.categoryId,
            articleId: c.articleId,
            remember: c.remember,
          });
        if (c.kind === 'income') out.push({ ...base(line), incomeTypeId: c.incomeTypeId });
      }
    }
    // Договоры, которые теперь знаем: файл → счёт и ответы из диалога
    const bankRefs = [
      ...preview.files
        .filter((f) => f.contract && !f.recognized)
        .map((f) => ({ accountId: f.accountId, ref: f.contract! })),
      ...Object.entries(refs).map(([ref, accountId]) => ({ accountId, ref })),
    ];
    if (!out.length) return toast('Нечего добавлять');
    setBusy(true);
    try {
      const r = await api<{ added: number; transfers: number; later: number; rules: number }>(
        `/budgets/${budgetId}/statements/apply`,
        { method: 'POST', body: { lines: out, bankRefs } },
      );
      await qc.invalidateQueries({ queryKey: ['budgets', budgetId] });
      const parts = [
        r.added && `добавлено ${r.added} ${plural(r.added, ['операция', 'операции', 'операций'])}`,
        r.transfers && `переводов ${r.transfers}`,
        r.later && `разобрать позже ${r.later}`,
        r.rules && `правил ${r.rules} ⚡`,
      ].filter(Boolean);
      toast(parts.join(' · ').replace(/^./, (c) => c.toUpperCase()));
      navigate(r.later ? '/sort' : '/operations');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не получилось');
      setBusy(false);
    }
  }

  const willAdd =
    count('transfer') +
    count('rule') +
    groups.reduce((s, g) => {
      const c = choiceOf(g);
      if (c.kind === 'skip') return s;
      if (!isComplete(c) && !later) return s;
      return s + g.lines.length - c.excluded.length;
    }, 0);
  const laterCount = groups.reduce((s, g) => {
    const c = choiceOf(g);
    return c.kind !== 'skip' && !isComplete(c) ? s + g.lines.length - c.excluded.length : s;
  }, 0);

  return (
    <>
      <BackTitle>Импорт выписок</BackTitle>

      {!preview ? (
        <section className="sec">
          <label className="drop">
            📎 {busy ? 'Разбираю…' : 'Загрузить выписки'}
            <small>PDF или CSV, можно сразу несколько: карта, накопительный, кредитка</small>
            <input
              type="file"
              multiple
              accept=".csv,text/csv,.pdf,application/pdf"
              disabled={busy || !defaultAccount}
              onChange={(e) => {
                const list = [...(e.target.files ?? [])];
                e.target.value = '';
                setFiles(list);
                setFileAccounts(list.map(() => null));
                setRefs({});
                setChoices({});
                void analyze(
                  list,
                  list.map(() => null),
                  {},
                );
              }}
            />
          </label>
          {error && <p className="error center">{error}</p>}
          <div className="card" style={{ fontSize: 14 }}>
            <b>Как это работает</b>
            <p className="muted" style={{ margin: '6px 0 0' }}>
              Сначала разберу всё сам: что уже записано, что подходит под правила, какие переводы —
              между твоими счетами. Остальное соберу в группы по получателю: на каждую — один ответ.
              Скан PDF не подойдёт, нужна выписка или справка о движении средств.
            </p>
          </div>
        </section>
      ) : (
        <>
          <section className="sec">
            <div className="sec-h">
              <span>Файлы → счета</span>
            </div>
            {preview.files.map((f, i) => (
              <div key={i} className="card" style={{ marginBottom: 10, padding: 12 }}>
                <span style={{ fontSize: 14 }}>
                  📄 {f.name}
                  <small className="muted" style={{ display: 'block', fontSize: 12 }}>
                    {f.lines} {plural(f.lines, ['операция', 'операции', 'операций'])}
                    {f.contract && ` · договор ${f.contract}`}
                    {f.recognized && ' · счёт узнан ✓'}
                  </small>
                </span>
                <AccountChips
                  accounts={active}
                  value={f.accountId}
                  onChange={(id) => {
                    const next = files.map((_, k) => (k === i ? id : (fileAccounts[k] ?? null)));
                    setFileAccounts(next);
                    void analyze(files, next);
                  }}
                />
              </div>
            ))}
          </section>

          <section className="sec">
            <div className="sec-h">
              <span>Какие даты брать</span>
              <span className="num">
                в выписке {allLines.length ? `${ddmm(minDate)}–${ddmm(maxDate)}` : '—'}
              </span>
            </div>
            <div className="chips">
              {[
                lastEntry && {
                  label: `с последнего заполненного · ${ddmm(lastEntry)}`,
                  value: lastEntry,
                },
                current && {
                  label: `с начала периода · ${ddmm(current.start)}`,
                  value: current.start,
                },
                { label: `с начала месяца · ${ddmm(monthStart)}`, value: monthStart },
                { label: 'всё из выписки', value: '' },
              ]
                .filter((x): x is { label: string; value: string } => Boolean(x))
                .map((o) => (
                  <button
                    key={o.label}
                    className={`chip${from === o.value ? ' on' : ''}`}
                    onClick={() => setFromPick(o.value)}
                  >
                    {o.label}
                  </button>
                ))}
            </div>
            <label className="field" style={{ marginTop: 8 }}>
              <span>или с даты</span>
              <input
                className="input"
                type="date"
                value={from}
                max={maxDate || undefined}
                onChange={(e) => setFromPick(e.target.value)}
              />
            </label>
            {from && allLines.length > lines.length && (
              <p className="muted" style={{ fontSize: 12, margin: '6px 4px 0' }}>
                Раньше {ddmm(from)} — {allLines.length - lines.length}{' '}
                {plural(allLines.length - lines.length, ['операция', 'операции', 'операций'])}, их
                не трогаю.
              </p>
            )}
          </section>

          <section className="sec">
            <div className="card plan-sum num">
              <span>Найдено операций</span>
              <b>{lines.length}</b>
              <span>✓ уже есть у тебя</span>
              <b>{count('exists')}</b>
              <span>✨ по правилам</span>
              <b>{count('rule')}</b>
              <span>↔ переводы между своими</span>
              <b>{count('transfer')}</b>
              <span>? осталось разобрать</span>
              <b>
                {open} {plural(open, ['группа', 'группы', 'групп'])}
              </b>
            </div>
          </section>

          {frequent.length > 0 && (
            <section className="sec">
              <div className="sec-h">
                <span>Разберём непонятное</span>
                <span>одна группа — один ответ</span>
              </div>
              {frequent.map((g) => (
                <GroupCard
                  key={g.key}
                  g={g}
                  choice={choiceOf(g)}
                  onChange={(patch) => setChoice(g, patch)}
                  onOwnAccount={(id) => pickOwnAccount(g, id)}
                  accounts={active}
                  catalog={catalog.data}
                  busy={busy}
                />
              ))}
            </section>
          )}

          {singles.length > 0 && (
            <section className="sec">
              <div className="sec-h">
                <span>Разовые операции · {singles.length}</span>
                <button
                  className="link"
                  style={{ padding: 0, fontSize: 13 }}
                  onClick={() => setShowSingles(!showSingles)}
                >
                  {showSingles ? 'свернуть' : 'разобрать'}
                </button>
              </div>
              {!showSingles ? (
                <div className="card row" style={{ padding: 12, fontSize: 14 }}>
                  <span className="muted">
                    По одной операции у каждого получателя —{' '}
                    {formatRub(singles.reduce((a, g) => a + g.total, 0))}
                  </span>
                  <button
                    className="chip"
                    onClick={() => {
                      for (const g of singles)
                        if (!isComplete(choiceOf(g))) setChoice(g, { kind: 'skip' });
                    }}
                  >
                    пропустить все
                  </button>
                </div>
              ) : (
                singles.map((g) => (
                  <GroupCard
                    key={g.key}
                    g={g}
                    choice={choiceOf(g)}
                    onChange={(patch) => setChoice(g, patch)}
                    onOwnAccount={(id) => pickOwnAccount(g, id)}
                    accounts={active}
                    catalog={catalog.data}
                    busy={busy}
                  />
                ))
              )}
            </section>
          )}

          <section className="sec">
            {laterCount > 0 && (
              <label className="ck card" style={{ padding: 12, marginBottom: 12 }}>
                <input type="checkbox" checked={later} onChange={() => setLater(!later)} />
                <span className="t">
                  Остальное — разберу позже ({laterCount})
                  <small>
                    запишу в «Не разобрано»: деньги на счетах сойдутся, а категории назначишь потом
                    в «Разобрать»
                  </small>
                </span>
              </label>
            )}
            {error && <p className="error center">{error}</p>}
            <button className="btn" disabled={!willAdd || busy} onClick={() => void apply()}>
              {busy ? 'Минутку…' : `Добавить ${willAdd}`}
            </button>
            <button
              className="link"
              style={{ width: '100%' }}
              onClick={() => {
                setPreview(null);
                setFiles([]);
              }}
            >
              Другие файлы
            </button>
          </section>
        </>
      )}
    </>
  );
}

function isComplete(c: Choice) {
  if (c.kind === 'category') return Boolean(c.categoryId);
  if (c.kind === 'income') return Boolean(c.incomeTypeId);
  if (c.kind === 'account') return Boolean(c.accountId);
  return c.kind === 'skip';
}

function AccountChips({
  accounts,
  value,
  exclude,
  onChange,
}: {
  accounts: AccountDto[];
  value: string | null;
  exclude?: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="chips" style={{ margin: '8px 0 0' }}>
      {accounts
        .filter((a) => a.id !== exclude)
        .map((a) => (
          <button
            key={a.id}
            className={`chip${a.id === value ? ' on' : ''}`}
            onClick={() => onChange(a.id)}
          >
            {ICON[a.type]} {a.name}
          </button>
        ))}
    </div>
  );
}

function GroupCard({
  g,
  choice,
  onChange,
  onOwnAccount,
  accounts,
  catalog,
  busy,
}: {
  g: Group;
  choice: Choice;
  onChange: (patch: Partial<Choice>) => void;
  onOwnAccount: (id: string) => void;
  accounts: AccountDto[];
  catalog: CatalogResponse | undefined;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Длинные группы (сотни переводов) — порциями
  const [limit, setLimit] = useState(10);
  const dates = g.lines.map((l) => l.line.date).sort();
  const cat = catalog?.categories.find((c) => c.id === choice.categoryId);
  const fromAccount = g.lines[0]!.line.accountId;
  const tab = (kind: Choice['kind'], label: string) => (
    <button
      className={`chip${choice.kind === kind ? ' on' : ''}`}
      onClick={() => onChange({ kind })}
      style={{ fontSize: 13 }}
    >
      {label}
    </button>
  );

  return (
    <div
      className="card"
      style={{ marginBottom: 12, padding: 14, opacity: choice.kind === 'skip' ? 0.6 : 1 }}
    >
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <span>
          {g.title}
          <small className="muted" style={{ display: 'block', fontSize: 12 }}>
            {g.lines.length} {plural(g.lines.length, ['операция', 'операции', 'операций'])} ·{' '}
            {ddmm(dates[0]!)}
            {dates[0] !== dates.at(-1) ? `–${ddmm(dates.at(-1)!)}` : ''}
          </small>
        </span>
        <b className={`num ${g.sign > 0 ? 'pos' : ''}`}>
          {g.sign > 0 ? '+' : ''}
          {formatRub(g.total)}
        </b>
      </div>

      <div className="chips" style={{ margin: '10px 0 0' }}>
        {accounts.length > 1 && tab('account', '↔ Мой счёт')}
        {g.sign < 0 ? tab('category', 'Расход') : tab('income', 'Доход')}
        {tab('skip', 'Пропустить')}
      </div>

      {choice.kind === 'account' && (
        <>
          <AccountChips
            accounts={accounts}
            value={choice.accountId}
            exclude={fromAccount}
            onChange={(id) => !busy && onOwnAccount(id)}
          />
          <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
            {g.counterRef
              ? `Запомню договор ${g.counterRef} — в следующий раз узнаю сам`
              : 'Перевод между своими счетами: не расход и не доход'}
          </p>
        </>
      )}
      {choice.kind === 'category' && (
        <>
          <div className="chips scroll" style={{ margin: '8px -14px 0' }}>
            {catalog?.categories.map((c) => (
              <button
                key={c.id}
                className={`chip${c.id === choice.categoryId ? ' on' : ''}`}
                onClick={() => onChange({ categoryId: c.id, articleId: null })}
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
                  className={`chip${a.id === choice.articleId ? ' on' : ''}`}
                  onClick={() => onChange({ articleId: a.id === choice.articleId ? null : a.id })}
                >
                  {a.name}
                </button>
              ))}
            </div>
          )}
          <label className="ck" style={{ borderTop: 0, padding: '4px 0 0' }}>
            <input
              type="checkbox"
              checked={choice.remember}
              onChange={() => onChange({ remember: !choice.remember })}
            />
            <span className="t">⚡ запомнить — дальше разложу сам</span>
          </label>
        </>
      )}
      {choice.kind === 'income' && (
        <div className="chips scroll" style={{ margin: '8px -14px 0' }}>
          {catalog?.incomeTypes.map((t) => (
            <button
              key={t.id}
              className={`chip${t.id === choice.incomeTypeId ? ' on' : ''}`}
              onClick={() => onChange({ incomeTypeId: t.id })}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}

      {g.lines.length > 1 && (
        <button
          className="link"
          style={{ padding: '8px 0 0', fontSize: 13 }}
          onClick={() => setOpen(!open)}
        >
          {open ? 'скрыть операции ▴' : 'показать операции ▾'}
        </button>
      )}
      {(open || g.lines.length === 1) &&
        g.lines.slice(0, limit).map(({ line, index }) => (
          <label key={index} className="ck">
            <input
              type="checkbox"
              checked={!choice.excluded.includes(index)}
              onChange={() =>
                onChange({
                  excluded: choice.excluded.includes(index)
                    ? choice.excluded.filter((x) => x !== index)
                    : [...choice.excluded, index],
                })
              }
            />
            <span className="t">
              {ddmm(line.date)}
              {g.lines.length === 1 ? '' : ` · ${line.description}`}
            </span>
            <span className="num">{formatRub(line.amount)}</span>
          </label>
        ))}
      {open && g.lines.length > limit && (
        <button
          className="link"
          style={{ display: 'block', margin: '10px auto 0' }}
          onClick={() => setLimit(limit + 50)}
        >
          показать ещё {Math.min(50, g.lines.length - limit)} из {g.lines.length - limit}
        </button>
      )}
    </div>
  );
}
