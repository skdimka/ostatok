import type { CopySourcesResponse, PlanSuggestion } from '@ostatok/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api/client';
import { ddmm, formatRub, plural } from '../lib/format';

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <>
      <div className="veil" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label={title}>
        <button className="sheet-x" onClick={onClose} aria-label="Закрыть">
          ✕
        </button>
        <div className="grab" />
        <h3 style={{ margin: '0 0 4px', fontWeight: 900 }}>{title}</h3>
        {children}
      </div>
    </>
  );
}

const range = (p: { start: string; end: string }) => `${ddmm(p.start)} – ${ddmm(p.end)}`;

/** Скопировать план из любого из последних периодов. */
export function CopySheet({
  budgetId,
  periodKey,
  replaces,
  busy,
  onCopy,
  onClose,
}: {
  budgetId: string;
  periodKey: string;
  /** В плане уже что-то есть — предупредить, что заменится. */
  replaces: boolean;
  busy: boolean;
  onCopy: (from: string) => void;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: ['budgets', budgetId, 'copy-sources', periodKey] as const,
    queryFn: () =>
      api<CopySourcesResponse>(`/budgets/${budgetId}/periods/${periodKey}/plan/copy-sources`),
  });
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = picked ?? q.data?.recommended ?? null;
  const sel = q.data?.periods.find((p) => p.key === chosen);
  return (
    <Sheet title="Скопировать план" onClose={onClose}>
      <p className="muted" style={{ margin: '0 0 8px', fontSize: 14 }}>
        Суммы возьму из выбранного периода. Неоплаченное с переносом — всегда из прошлого.
      </p>
      {q.isPending ? (
        <div className="empty">🦔 Ищу периоды…</div>
      ) : !q.data?.periods.length ? (
        <div className="empty">В прошлых периодах плана ещё не было</div>
      ) : (
        q.data.periods.map((p) => (
          <label key={p.key} className="ck">
            <input
              type="radio"
              name="copy-from"
              checked={p.key === chosen}
              onChange={() => setPicked(p.key)}
            />
            <span className="t">
              {range(p)}
              {p.key === q.data!.recommended && <span className="tag">тот же день ЗП</span>}
              <small className="num">
                расходы {formatRub(p.expenses)} · доходы {formatRub(p.incomes)}
              </small>
            </span>
          </label>
        ))
      )}
      {replaces && sel && (
        <p className="muted center" style={{ fontSize: 13, margin: '10px 0 0' }}>
          Текущий план этого периода заменится.
        </p>
      )}
      <button
        className="btn"
        style={{ marginTop: 12 }}
        disabled={!sel || busy}
        onClick={() => sel && onCopy(sel.key)}
      >
        {sel ? `Скопировать с ${range(sel)}` : 'Скопировать'}
      </button>
    </Sheet>
  );
}

/** «Составить автоматически»: план по средним фактам похожих периодов. */
export function SuggestSheet({
  budgetId,
  periodKey,
  onApply,
  onClose,
}: {
  budgetId: string;
  periodKey: string;
  onApply: (s: PlanSuggestion) => void;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: ['budgets', budgetId, 'plan-suggest', periodKey] as const,
    queryFn: () => api<PlanSuggestion>(`/budgets/${budgetId}/periods/${periodKey}/plan/suggest`),
  });
  const s = q.data;
  const exp = s?.expenses.reduce((a, e) => a + e.amount, 0) ?? 0;
  const inc = s?.incomes.reduce((a, e) => a + e.amount, 0) ?? 0;
  return (
    <Sheet title="Составить автоматически" onClose={onClose}>
      {q.isPending ? (
        <div className="empty">🦔 Смотрю прошлые периоды…</div>
      ) : !s?.basedOn.length ? (
        <div className="empty">
          Пока не на чем учиться — нужны прошлые периоды с записанными тратами.
        </div>
      ) : (
        <>
          <p className="muted" style={{ margin: '0 0 10px', fontSize: 14 }}>
            {s.sameDay
              ? 'Взял периоды с тем же днём зарплаты'
              : 'Периодов с тем же днём зарплаты нет — взял последние'}
            : {s.basedOn.map(range).join(', ')}. По каждой строке — сколько в среднем реально ушло,
            с округлением вверх до 100&nbsp;₽.
          </p>
          <div className="calc num" style={{ marginBottom: 12 }}>
            <span>
              расходы · {s.expenses.length}{' '}
              {plural(s.expenses.length, ['строка', 'строки', 'строк'])}
            </span>
            <b>{formatRub(exp)}</b>
            <span>доходы</span>
            <b>{formatRub(inc)}</b>
          </div>
          <p className="muted center" style={{ fontSize: 13, margin: '0 0 10px' }}>
            Заполню план этого периода — проверь и нажми «Сохранить план».
          </p>
          <button className="btn" onClick={() => onApply(s)}>
            Заполнить план
          </button>
        </>
      )}
    </Sheet>
  );
}
