import type { PlanResponse, PlanSuggestion } from '@ostatok/shared';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  useCatalog,
  useCopyPrevious,
  usePlan,
  useSavePlan,
  useSummary,
  useTemplates,
} from '../api/hooks';
import { Keypad, pressKey } from '../components/Keypad';
import { CopySheet, SuggestSheet } from '../components/PlanHelpers';
import { PeriodBar, usePeriodParam } from '../components/PeriodBar';
import { TemplatesSheet } from '../components/TemplatesSheet';
import { useShell } from '../components/Shell';
import { ddmm, formatRub, parseRub } from '../lib/format';

const k = (categoryId: string, articleId: string | null) => `${categoryId}/${articleId ?? ''}`;
const toInput = (kop: number) => (kop ? String(kop / 100).replace('.', ',') : '');

type Draft = Record<string, string>;

function draftFrom(plan: PlanResponse): { exp: Draft; inc: Draft } {
  const exp: Draft = {};
  const inc: Draft = {};
  for (const e of plan.expenses) exp[k(e.categoryId, e.articleId)] = toInput(e.amount);
  for (const i of plan.incomes) inc[i.incomeTypeId] = toInput(i.amount);
  return { exp, inc };
}

const amountOf = (s: string | undefined) => (s ? (parseRub(s) ?? NaN) : 0);

export function PlanPage() {
  const { budgetId, toast } = useShell();
  const [key, setKey] = usePeriodParam();
  const plan = usePlan(budgetId, key);
  const catalog = useCatalog(budgetId);
  const summary = useSummary(budgetId, key);
  const periodKey = plan.data?.period.key ?? key;
  const save = useSavePlan(budgetId, periodKey);
  const copy = useCopyPrevious(budgetId, periodKey);
  const templates = useTemplates(budgetId);

  const [draft, setDraft] = useState<{ exp: Draft; inc: Draft } | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const [sheet, setSheet] = useState<'copy' | 'suggest' | null>(null);
  // Ввод суммы — своя клавиатура в шторке, без клавиатуры iPhone
  const [pad, setPad] = useState<{
    label: string;
    value: string;
    fresh: boolean;
    apply: (v: string) => void;
  } | null>(null);

  const saved = useMemo(() => (plan.data ? draftFrom(plan.data) : null), [plan.data]);
  useEffect(() => {
    setDraft(saved);
    setSheet(null);
    // Категории по умолчанию свёрнуты — итог виден, статьи по тапу
    setOpen(new Set());
  }, [saved, plan.data]);

  if (plan.isPending || catalog.isPending || !draft)
    return <div className="empty">🦔 Загружаю план…</div>;
  if (!plan.data || !catalog.data) return <div className="empty">Не удалось загрузить план</div>;

  const p = plan.data;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const invalid = [...Object.values(draft.exp), ...Object.values(draft.inc)].some(
    (v) => v && (parseRub(v) === null || parseRub(v)! < 0),
  );
  const expTotal = Object.values(draft.exp).reduce((a, v) => a + (amountOf(v) || 0), 0);
  const incTotal = Object.values(draft.inc).reduce((a, v) => a + (amountOf(v) || 0), 0);
  const facts = new Map(summary.data?.expenses.map((l) => [k(l.categoryId, l.articleId), l.fact]));
  const carried = new Map(p.expenses.map((e) => [k(e.categoryId, e.articleId), e.carriedOver]));
  const empty = p.expenses.length === 0 && p.incomes.length === 0;

  const setExp = (key: string, v: string) =>
    setDraft({ ...draft, exp: { ...draft.exp, [key]: v } });
  const setInc = (id: string, v: string) => setDraft({ ...draft, inc: { ...draft.inc, [id]: v } });

  async function onSave() {
    try {
      await save.mutateAsync({
        expenses: Object.entries(draft!.exp)
          .filter(([, v]) => amountOf(v) > 0)
          .map(([key, v]) => {
            const [categoryId, articleId] = key.split('/');
            return { categoryId: categoryId!, articleId: articleId || null, amount: amountOf(v) };
          }),
        incomes: Object.entries(draft!.inc)
          .filter(([, v]) => amountOf(v) > 0)
          .map(([incomeTypeId, v]) => ({ incomeTypeId, amount: amountOf(v) })),
      });
      toast('План сохранён ✓');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Не удалось сохранить');
    }
  }

  async function onCopy(from: string) {
    try {
      await copy.mutateAsync(from);
      setSheet(null);
      toast(`Скопировано с ${ddmm(from)}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Не удалось скопировать');
    }
  }

  function onSuggest(s: PlanSuggestion) {
    setDraft(
      (d) =>
        d && {
          exp: Object.fromEntries(
            s.expenses.map((e) => [k(e.categoryId, e.articleId), toInput(e.amount)]),
          ),
          inc: Object.fromEntries(s.incomes.map((i) => [i.incomeTypeId, toInput(i.amount)])),
        },
    );
    setSheet(null);
    toast('План составлен — проверь и сохрани');
  }

  const pin = (value: string, onChange: (v: string) => void, label: string) => (
    <button
      type="button"
      className="pin num"
      aria-label={`${label}: ${value || '0'}`}
      onClick={() =>
        setPad({ label, value: value.replace('.', ','), fresh: true, apply: onChange })
      }
      style={value && parseRub(value) === null ? { borderColor: 'var(--minus)' } : undefined}
    >
      {value ? value.replace('.', ',') : <span className="muted">0</span>}
    </button>
  );

  return (
    <>
      <div className="title">План</div>
      {summary.data && <PeriodBar {...summary.data} onChange={setKey} />}

      <section className="card plan-sum num" style={{ margin: '14px var(--gx) 0' }}>
        <span>💰 Доходы</span>
        <b>{formatRub(incTotal)}</b>
        <span>Расходы</span>
        <b>{formatRub(expTotal)}</b>
        <span className="tot">Баланс плана</span>
        <span className={`tot ${incTotal - expTotal < 0 ? 'neg' : 'pos'}`}>
          {formatRub(incTotal - expTotal)}
        </span>
      </section>

      <div className="actions">
        {p.previousKey && (
          <button className="btn ghost" onClick={() => setSheet('copy')}>
            Скопировать…
          </button>
        )}
        {(templates.data?.length ?? 0) > 0 ? (
          <button className="btn ghost" onClick={() => setPicking(true)}>
            Из шаблонов
          </button>
        ) : (
          <Link className="btn ghost" to="/templates">
            Шаблоны 🔁
          </Link>
        )}
      </div>
      {p.previousKey && (
        <div className="actions">
          <button className="btn ghost" onClick={() => setSheet('suggest')}>
            ✨ Составить автоматически
          </button>
        </div>
      )}

      <section className="sec">
        <div className="sec-h">
          <span>Доходы</span>
          <span>план</span>
        </div>
        <div className="list">
          {catalog.data.incomeTypes.map((t) => (
            <div key={t.id} className="li">
              <span className="t">
                {t.name}
                <small>
                  {!t.earning ? 'временные деньги' : t.guaranteed ? 'ожидается' : 'цель'}
                </small>
              </span>
              {pin(draft.inc[t.id] ?? '', (v) => setInc(t.id, v), t.name)}
            </div>
          ))}
        </div>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>Расходы · порядок оплаты</span>
          <span>план</span>
        </div>
        <div className="list">
          {catalog.data.categories.map((c) => {
            const isOpen = open.has(c.id);
            const catKey = k(c.id, null);
            const sumArticles = c.articles.reduce(
              (a, ar) => a + (amountOf(draft.exp[k(c.id, ar.id)]) || 0),
              0,
            );
            const fact = [catKey, ...c.articles.map((a) => k(c.id, a.id))].reduce(
              (a, x) => a + (facts.get(x) ?? 0),
              0,
            );
            const hasArticles = c.articles.length > 0;
            const catAmount = amountOf(draft.exp[catKey]) || 0;
            const toggle = () => {
              const next = new Set(open);
              if (isOpen) next.delete(c.id);
              else next.add(c.id);
              setOpen(next);
            };
            return (
              <div key={c.id}>
                <div
                  className="li"
                  onClick={hasArticles ? toggle : undefined}
                  style={hasArticles ? { cursor: 'pointer' } : undefined}
                >
                  <span className="ico">{c.icon ?? '•'}</span>
                  <span className="t">
                    {c.name} {hasArticles && <span className="muted">{isOpen ? '▴' : '▾'}</span>}
                    {(carried.get(catKey) ?? 0) > 0 && (
                      <span className="tag">+{formatRub(carried.get(catKey)!)} перенос</span>
                    )}
                    <small className="num">
                      {[fact ? `потрачено ${formatRub(fact)}` : c.carryOver ? 'с переносом' : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  {hasArticles ? (
                    <span className="pin-sum num" aria-label={`${c.name}: итого по статьям`}>
                      {formatRub(sumArticles + catAmount)}
                    </span>
                  ) : (
                    pin(draft.exp[catKey] ?? '', (v) => setExp(catKey, v), c.name)
                  )}
                </div>
                {hasArticles && isOpen && (
                  <>
                    {c.articles.map((a) => (
                      <div key={a.id} className="li sub">
                        <span className="t" style={{ fontSize: 14 }}>
                          {a.name}
                        </span>
                        {pin(
                          draft.exp[k(c.id, a.id)] ?? '',
                          (v) => setExp(k(c.id, a.id), v),
                          a.name,
                        )}
                      </div>
                    ))}
                    <div className="li sub">
                      <span className="t" style={{ fontSize: 14 }}>
                        Прочее
                        <small>без статьи</small>
                      </span>
                      {pin(draft.exp[catKey] ?? '', (v) => setExp(catKey, v), `${c.name}: прочее`)}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
        <p className="muted" style={{ fontSize: 12, margin: '8px 4px 0' }}>
          У категорий со статьями сумма считается сама — меняй статьи внутри. «Прочее» — на то, что
          не расписано по статьям.
        </p>
      </section>

      {sheet === 'copy' && (
        <CopySheet
          budgetId={budgetId}
          periodKey={p.period.key}
          replaces={!empty}
          busy={copy.isPending}
          onCopy={(from) => void onCopy(from)}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'suggest' && (
        <SuggestSheet
          budgetId={budgetId}
          periodKey={p.period.key}
          onApply={onSuggest}
          onClose={() => setSheet(null)}
        />
      )}

      {picking && (
        <TemplatesSheet
          budgetId={budgetId}
          periodKey={p.period.key}
          catalog={catalog.data}
          inPlan={(c, a) => amountOf(draft.exp[k(c, a)]) || 0}
          onAdd={(items) => {
            setDraft(
              (d) =>
                d && {
                  ...d,
                  exp: {
                    ...d.exp,
                    ...Object.fromEntries(
                      items.map((i) => [k(i.categoryId, i.articleId), toInput(i.share)]),
                    ),
                  },
                },
            );
            toast('Добавлено в план — не забудь сохранить');
          }}
          onClose={() => setPicking(false)}
        />
      )}

      {pad && (
        <>
          <div className="veil" onClick={() => setPad(null)} />
          <div className="sheet" role="dialog" aria-label={pad.label}>
            <button className="sheet-x" onClick={() => setPad(null)} aria-label="Закрыть">
              ✕
            </button>
            <div className="grab" />
            <h3 style={{ margin: '4px 0 0', fontWeight: 900 }}>{pad.label}</h3>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 14 }}>
              сумма в плане на период
            </p>
            <div className="amount num">{pad.value || '0'}&nbsp;₽</div>
            <Keypad
              onPress={(k) =>
                setPad({ ...pad, value: pressKey(pad.value, k, pad.fresh), fresh: false })
              }
            />
            <button
              className="btn"
              onClick={() => {
                const v = pad.value.replace(/,$/, '');
                pad.apply(parseRub(v || '0') ? v : '');
                setPad(null);
              }}
            >
              Готово
            </button>
          </div>
        </>
      )}

      {dirty && (
        <div className="savebar">
          <button className="btn" onClick={onSave} disabled={invalid || save.isPending}>
            {invalid ? 'Проверь суммы' : save.isPending ? 'Сохраняю…' : 'Сохранить план'}
          </button>
        </div>
      )}
    </>
  );
}
