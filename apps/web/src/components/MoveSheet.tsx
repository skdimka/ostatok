import type { SummaryResponse } from '@ostatok/shared';
import { unpaidLines } from '@ostatok/core';
import { useState } from 'react';
import { usePlan, useSavePlan } from '../api/hooks';
import { formatRub, parseRub } from '../lib/format';
import { Keypad, keypadValue, pressKey } from './Keypad';

type Line = SummaryResponse['expenses'][number];

/**
 * «Что подвинуть?»: когда не хватает, уменьшаем неоплаченные строки плана.
 * Меняется только план текущего периода; факт и деньги не трогаем.
 */
export function MoveSheet({
  budgetId,
  summary,
  onClose,
  onDone,
}: {
  budgetId: string;
  summary: SummaryResponse;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const key = summary.period.key;
  const plan = usePlan(budgetId, key);
  const save = useSavePlan(budgetId, key);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Line | null>(null);
  const [value, setValue] = useState('');
  const [fresh, setFresh] = useState(true);
  // Только то, что действительно не оплачено с учётом категории
  const lines = unpaidLines(summary.expenses);
  const remainder = summary.totals.remainder;

  /** Новая сумма плана строки; меньше оплаченного не опускаем. */
  async function setPlan(line: Line, amount: number) {
    if (!plan.data || busy) return;
    setBusy(true);
    const newAmount = Math.max(line.fact, amount);
    const expenses = plan.data.expenses
      .map((e) =>
        e.categoryId === line.categoryId && e.articleId === line.articleId
          ? { ...e, amount: newAmount }
          : e,
      )
      .filter((e) => e.amount > 0)
      .map(({ categoryId, articleId, amount }) => ({ categoryId, articleId, amount }));
    try {
      await save.mutateAsync({ expenses, incomes: plan.data.incomes });
      const after = remainder + (line.plan - newAmount);
      if (remainder < 0 && after >= 0) onDone('Вышли в плюс! 🎉');
      setEditing(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="veil" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Что подвинуть">
        <button className="sheet-x" onClick={onClose} aria-label="Закрыть">
          ✕
        </button>
        <div className="grab" />
        <h3 style={{ margin: '4px 0 4px', fontWeight: 900 }}>Что подвинуть?</h3>
        <p className="muted" style={{ margin: '0 0 8px', fontSize: 14 }}>
          Уменьши план там, где можно потерпеть. Оплаченное не трогаем.
        </p>
        <p className="num" style={{ margin: '0 0 4px' }}>
          Остаток сейчас: <b className={remainder < 0 ? 'neg' : 'pos'}>{formatRub(remainder)}</b>
        </p>
        {editing ? (
          <EditLine
            line={editing}
            value={value}
            busy={busy}
            onValue={(v) => {
              setValue(v);
              setFresh(false);
            }}
            fresh={fresh}
            onSave={(amount) => void setPlan(editing, amount)}
            onRemove={() => void setPlan(editing, 0)}
            onBack={() => setEditing(null)}
          />
        ) : lines.length === 0 ? (
          <div className="empty">Двигать больше нечего</div>
        ) : (
          lines.map((l) => (
            <div
              key={`${l.categoryId}/${l.articleId}`}
              className="ck"
              style={{ cursor: 'default' }}
            >
              <span className="ico">{l.icon ?? '•'}</span>
              <span className="t" style={{ minWidth: 0 }}>
                {l.name}
                <small className="num">
                  <span style={{ display: 'block', whiteSpace: 'nowrap' }}>
                    план {formatRub(l.plan)}
                  </span>
                  <span style={{ display: 'block', whiteSpace: 'nowrap' }}>
                    не оплачено {formatRub(l.left)}
                  </span>
                </small>
              </span>
              <button
                className="chip"
                disabled={busy}
                onClick={() => {
                  setValue(keypadValue(l.plan));
                  setFresh(true);
                  setEditing(l);
                }}
                style={{ padding: '6px 12px', fontSize: 13, flexShrink: 0 }}
              >
                изменить
              </button>
            </div>
          ))
        )}
        {!editing && (
          <button className="btn" style={{ marginTop: 14 }} onClick={onClose}>
            Готово
          </button>
        )}
      </div>
    </>
  );
}

function EditLine({
  line,
  value,
  busy,
  onValue,
  onSave,
  onRemove,
  onBack,
  fresh,
}: {
  line: Line;
  value: string;
  busy: boolean;
  onValue: (v: string) => void;
  onSave: (amount: number) => void;
  onRemove: () => void;
  onBack: () => void;
  fresh: boolean;
}) {
  const amount = parseRub(value || '0');
  const tooLow = amount !== null && amount < line.fact;
  const invalid = amount === null || amount < 0 || tooLow;
  const freed = amount !== null && !invalid ? line.plan - amount : 0;
  return (
    <div style={{ marginTop: 8 }}>
      <div className="ck" style={{ cursor: 'default' }}>
        <span className="ico">{line.icon ?? '•'}</span>
        <span className="t">
          {line.name}
          <small className="num">
            <span style={{ display: 'block' }}>сейчас в плане {formatRub(line.plan)}</span>
            <span style={{ display: 'block' }}>уже оплачено {formatRub(line.fact)}</span>
          </small>
        </span>
      </div>
      <p className="muted" style={{ fontSize: 13, margin: '10px 4px 0' }}>
        Новая сумма в плане
      </p>
      <div className="amount num">{value || '0'}&nbsp;₽</div>
      <Keypad onPress={(k) => onValue(pressKey(value, k, fresh))} />
      <p className="muted num center" style={{ fontSize: 13, margin: '0 4px' }}>
        {tooLow
          ? `Меньше оплаченного (${formatRub(line.fact)}) не получится`
          : freed > 0
            ? `Освободится ${formatRub(freed)}`
            : freed < 0
              ? `План вырастет на ${formatRub(-freed)}`
              : ' '}
      </p>
      <button
        className="btn"
        style={{ marginTop: 12 }}
        disabled={busy || invalid}
        onClick={() => amount !== null && onSave(amount)}
      >
        Сохранить
      </button>
      <button className="btn ghost" style={{ marginTop: 10 }} disabled={busy} onClick={onRemove}>
        {line.fact > 0 ? 'Оставить только оплаченное' : 'Убрать из плана'}
      </button>
      <button className="link" style={{ display: 'block', margin: '12px auto 0' }} onClick={onBack}>
        ← к списку
      </button>
    </div>
  );
}
