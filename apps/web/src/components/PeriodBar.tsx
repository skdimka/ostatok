import { daysInclusive } from '@ostatok/core';
import type { PeriodDto } from '@ostatok/shared';
import { useSearchParams } from 'react-router';
import { ddmm, localToday } from '../lib/format';

/** Выбранный период живёт в адресе: ?p=2026-11-25. По умолчанию — текущий. */
export function usePeriodParam(): [string, (key: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const key = params.get('p') ?? 'current';
  return [key, (k) => setParams(k ? { p: k } : {}, { replace: true })];
}

export function PeriodBar({
  period,
  isCurrent,
  previousKey,
  nextKey,
  onChange,
}: {
  period: PeriodDto;
  isCurrent: boolean;
  previousKey: string | null;
  nextKey: string | null;
  onChange: (key: string | null) => void;
}) {
  const today = localToday();
  let note: string;
  if (isCurrent) note = `осталось ${daysInclusive(today, period.end)} дн.`;
  else if (period.end < today) note = 'прошлый период';
  else note = `начнётся ${ddmm(period.start)}`;

  return (
    <>
      <div className="periodbar">
        <button
          className="sq"
          aria-label="Предыдущий период"
          disabled={!previousKey}
          onClick={() => previousKey && onChange(previousKey)}
        >
          ‹
        </button>
        <span className="dates num">
          {ddmm(period.start)} – {ddmm(period.end)}
        </span>
        <button
          className="sq"
          aria-label="Следующий период"
          disabled={!nextKey}
          onClick={() => nextKey && onChange(nextKey)}
        >
          ›
        </button>
      </div>
      <div className="sub">
        {note}
        {!isCurrent && (
          <>
            {' · '}
            <button className="link" style={{ padding: 0 }} onClick={() => onChange(null)}>
              к текущему
            </button>
          </>
        )}
      </div>
    </>
  );
}
