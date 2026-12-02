import type { TemplateDto } from '@ostatok/shared';
import { useState } from 'react';
import { ApiError } from '../api/client';
import { useCatalog, useSchedule, useTemplateActions, useTemplates } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { formatRub, parseRub } from '../lib/format';

type Rec = TemplateDto['recurrence'];
type Split = TemplateDto['split'];
const REC: { id: Rec; label: string }[] = [
  { id: 'month', label: 'в месяц' },
  { id: 'period', label: 'каждый период' },
  { id: 'day', label: 'в день' },
  { id: 'year', label: 'в год' },
];
const SPLIT: { id: Split; label: string }[] = [
  { id: 'even', label: 'Поровну' },
  { id: 'first', label: 'В первый' },
  { id: 'second', label: 'Во второй' },
  { id: 'custom', label: 'Своё' },
];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_IN = [
  'январе',
  'феврале',
  'марте',
  'апреле',
  'мае',
  'июне',
  'июле',
  'августе',
  'сентябре',
  'октябре',
  'ноябре',
  'декабре',
];

function describe(t: TemplateDto, twoPerMonth: boolean): string {
  const rec = REC.find((r) => r.id === t.recurrence)!.label;
  let how = '';
  if (t.recurrence === 'month' && twoPerMonth)
    how =
      t.split === 'even'
        ? ' · поровну на две ЗП'
        : t.split === 'first'
          ? ' · в первый период'
          : t.split === 'second'
            ? ' · во второй период'
            : ` · ${formatRub(t.firstAmount ?? 0)} + ${formatRub(t.amount - (t.firstAmount ?? 0))}`;
  if (t.recurrence === 'year' && t.month) how = ` · в ${MONTHS_IN[t.month - 1]}`;
  if (t.recurrence === 'day') how = ' · по числу дней периода';
  return `${formatRub(t.amount)} ${rec}${how}`;
}

/** Шаблоны: регулярные строки плана, которые сами попадают в каждый новый период. */
export function TemplatesPage() {
  const { budgetId, toast } = useShell();
  const templates = useTemplates(budgetId);
  const catalog = useCatalog(budgetId);
  const schedule = useSchedule(budgetId);
  const { save, remove } = useTemplateActions(budgetId);
  const twoPerMonth = schedule.data?.versions.at(-1)?.schedule.kind === 'semiMonthly';

  const [editing, setEditing] = useState<TemplateDto | 'new' | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [articleId, setArticleId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [rec, setRec] = useState<Rec>('month');
  const [split, setSplit] = useState<Split>('even');
  const [month, setMonth] = useState<number | null>(null);
  const [first, setFirst] = useState('');

  const open = (t: TemplateDto | 'new') => {
    setEditing(t);
    if (t === 'new') {
      setCategoryId(null);
      setArticleId(null);
      setAmount('');
      setRec('month');
      setSplit('even');
      setMonth(null);
      setFirst('');
    } else {
      setCategoryId(t.categoryId);
      setArticleId(t.articleId);
      setAmount(String(t.amount / 100).replace('.', ','));
      setRec(t.recurrence);
      setSplit(t.split);
      setMonth(t.month);
      setFirst(t.firstAmount === null ? '' : String(t.firstAmount / 100).replace('.', ','));
    }
  };

  const name = (c: string, a: string | null) => {
    const cat = catalog.data?.categories.find((x) => x.id === c);
    const art = cat?.articles.find((x) => x.id === a);
    return cat ? (art && art.name !== cat.name ? `${cat.name} · ${art.name}` : cat.name) : '—';
  };
  const cat = catalog.data?.categories.find((c) => c.id === categoryId);
  const kop = parseRub(amount);
  const firstKop = first ? parseRub(first) : null;
  const customBad =
    rec === 'month' && split === 'custom' && (firstKop === null || !kop || firstKop > kop);

  async function submit() {
    if (!categoryId || !kop) return;
    try {
      await save.mutateAsync({
        id: editing && editing !== 'new' ? editing.id : undefined,
        categoryId,
        articleId,
        amount: kop,
        recurrence: rec,
        split,
        firstAmount: split === 'custom' ? firstKop : null,
        month: rec === 'year' ? month : null,
      });
      toast('Шаблон сохранён 🔁');
      setEditing(null);
    } catch (e) {
      toast(e instanceof ApiError ? (e.body.issues?.[0]?.message ?? e.message) : 'Не получилось');
    }
  }

  return (
    <>
      <BackTitle>Шаблоны плана</BackTitle>
      <p className="muted" style={{ fontSize: 13, margin: '8px 20px 0' }}>
        Шаблоны сами заполняют план нового периода, когда закрываешь прошлый. Ещё их можно добавить
        кнопкой «Из шаблонов» на экране плана.
      </p>

      <section className="sec">
        <div className="sec-h">
          <span>Шаблоны</span>
          <span>в этот период</span>
        </div>
        <div className="list">
          {templates.data?.length ? (
            templates.data.map((t) => (
              <button key={t.id} className="li" onClick={() => open(t)}>
                <span className="ico">🔁</span>
                <span className="t">
                  {name(t.categoryId, t.articleId)}
                  <small>{describe(t, twoPerMonth)}</small>
                </span>
                <span className={`v num ${t.currentShare ? '' : 'muted'}`}>
                  {formatRub(t.currentShare)}
                </span>
              </button>
            ))
          ) : (
            <div className="empty">Пока нет шаблонов. Начни с квартиры или связи</div>
          )}
        </div>
      </section>

      <section className="sec">
        {editing ? (
          <div className="card">
            <div className="field">
              <span>Статья</span>
              <div className="chips scroll">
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
                <div className="chips scroll">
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
            </div>
            <label className="field">
              <span>Сумма</span>
              <input
                className="input num"
                inputMode="decimal"
                placeholder="0 ₽"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <div className="field">
              <span>Повтор</span>
              <div className="chips" style={{ margin: 0 }}>
                {REC.map((r) => (
                  <button
                    key={r.id}
                    className={`chip${r.id === rec ? ' on' : ''}`}
                    onClick={() => setRec(r.id)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
            {rec === 'month' && twoPerMonth && (
              <div className="field">
                <span>Как делить на 2 периода</span>
                <div className="chips" style={{ margin: 0 }}>
                  {SPLIT.map((s) => (
                    <button
                      key={s.id}
                      className={`chip${s.id === split ? ' on' : ''}`}
                      onClick={() => setSplit(s.id)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {rec === 'month' && twoPerMonth && split === 'custom' && (
              <label className="field">
                <span>В первый период месяца</span>
                <input
                  className="input num"
                  inputMode="decimal"
                  placeholder="0 ₽"
                  value={first}
                  onChange={(e) => setFirst(e.target.value)}
                />
                <small className="muted" style={{ display: 'block', margin: '6px 4px 0' }}>
                  {kop && firstKop !== null && firstKop <= kop
                    ? `во второй — ${formatRub(kop - firstKop)}`
                    : 'не больше всей суммы'}
                </small>
              </label>
            )}
            {rec === 'year' && (
              <div className="field">
                <span>В каком месяце</span>
                <div className="chips" style={{ margin: 0 }}>
                  {MONTHS.map((m, i) => (
                    <button
                      key={m}
                      className={`chip${month === i + 1 ? ' on' : ''}`}
                      onClick={() => setMonth(i + 1)}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="actions" style={{ margin: 0 }}>
              <button className="btn ghost" onClick={() => setEditing(null)}>
                Отмена
              </button>
              <button
                className="btn"
                disabled={
                  !categoryId || !kop || (rec === 'year' && !month) || customBad || save.isPending
                }
                onClick={() => void submit()}
              >
                Сохранить
              </button>
            </div>
            {editing !== 'new' && (
              <button
                className="link"
                style={{ marginTop: 10 }}
                onClick={() =>
                  remove.mutateAsync(editing.id).then(() => {
                    toast('Шаблон удалён');
                    setEditing(null);
                  })
                }
              >
                Удалить шаблон
              </button>
            )}
          </div>
        ) : (
          <button className="btn ghost" onClick={() => open('new')}>
            + Шаблон
          </button>
        )}
      </section>
    </>
  );
}
