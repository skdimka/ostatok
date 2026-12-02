import { daysInclusive, upcomingPeriods } from '@ostatok/core';
import type { ScheduleInput, ScheduleResponse } from '@ostatok/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '../api/client';
import { useSchedule } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { ddmm, localToday, weekday } from '../lib/format';
import { calendarOptions, holidaysFor, toCoreVersion } from '../lib/schedule';

type Freq = ScheduleInput['kind'];
const FREQS: { id: Freq; label: string }[] = [
  { id: 'monthly', label: 'Раз в месяц' },
  { id: 'semiMonthly', label: 'Два раза' },
  { id: 'calendarMonth', label: 'Календарный месяц' },
];

export function PeriodsPage() {
  const { budgetId } = useShell();
  const schedule = useSchedule(budgetId);
  if (!schedule.data) return <div className="empty">🦔 Загружаю…</div>;
  return <PeriodsForm data={schedule.data} />;
}

function PeriodsForm({ data }: { data: ScheduleResponse }) {
  const { budgetId, toast } = useShell();
  const qc = useQueryClient();
  const cur = data.versions.at(-1)?.schedule;
  const [freq, setFreq] = useState<Freq>(cur?.kind ?? 'semiMonthly');
  const [d1, setD1] = useState(cur && cur.kind !== 'calendarMonth' ? cur.day1 : 10);
  const [d2, setD2] = useState(cur?.kind === 'semiMonthly' ? cur.day2 : 25);
  const [shift, setShift] = useState<'before' | 'after' | 'none'>(
    cur && cur.kind !== 'calendarMonth' ? (cur.shift ?? 'before') : 'before',
  );
  const [holidays, setHolidays] = useState(
    cur && cur.kind !== 'calendarMonth' ? cur.holidays !== false : true,
  );
  const next = data.upcoming.slice(1, 4);
  const [from, setFrom] = useState(next[0]?.start ?? localToday());

  const input: ScheduleInput =
    freq === 'semiMonthly'
      ? { kind: 'semiMonthly', day1: d1, day2: d2, shift, holidays }
      : freq === 'monthly'
        ? { kind: 'monthly', day1: d1, shift, holidays }
        : { kind: 'calendarMonth' };
  const invalid = freq === 'semiMonthly' && d1 === d2;

  // Превью: прошлые версии + новая с выбранной даты
  let preview: ReturnType<typeof upcomingPeriods> = [];
  if (!invalid) {
    const versions = [
      ...data.versions
        .filter((v) => v.effectiveFrom < from)
        .map((v) => toCoreVersion(v.schedule, v.effectiveFrom)),
      toCoreVersion(input, from),
    ];
    try {
      preview = upcomingPeriods(
        versions,
        data.today,
        5,
        calendarOptions(holidaysFor(input, data.holidays)),
      );
    } catch {
      preview = [];
    }
  }

  const save = useMutation({
    mutationFn: () =>
      api<ScheduleResponse>(`/budgets/${budgetId}/schedule`, {
        method: 'PUT',
        body: { schedule: input, effectiveFrom: from },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['budgets', budgetId] });
      toast(`График сохранён с ${ddmm(from)}`);
    },
    onError: (e) => toast(e instanceof ApiError ? e.message : 'Не получилось'),
  });

  const day = (value: number, set: (v: number) => void, label: string) => (
    <input
      className="input day num"
      inputMode="numeric"
      aria-label={label}
      value={value}
      onChange={(e) =>
        set(Math.min(31, Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1)))
      }
    />
  );

  return (
    <>
      <BackTitle>Периоды</BackTitle>
      <section className="sec">
        <div className="field">
          <span>Как приходит доход</span>
          <div className="chips" style={{ margin: 0 }}>
            {FREQS.map((f) => (
              <button
                key={f.id}
                className={`chip${f.id === freq ? ' on' : ''}`}
                onClick={() => setFreq(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {freq !== 'calendarMonth' && (
          <>
            <div className="field">
              <span>Дни зарплаты</span>
              <div className="row" style={{ justifyContent: 'flex-start', gap: 10 }}>
                {day(d1, setD1, 'Первый день')}
                {freq === 'semiMonthly' && <>и {day(d2, setD2, 'Второй день')}</>}
                числа
              </div>
              {invalid && <p className="error">Два дня выплаты не могут совпадать</p>}
            </div>
            <div className="field">
              <span>Если день выплаты — выходной</span>
              <div className="chips" style={{ margin: 0 }}>
                {(
                  [
                    ['before', 'Раньше (ТК РФ)'],
                    ['after', 'Позже'],
                    ['none', 'Не сдвигать'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    className={`chip${shift === id ? ' on' : ''}`}
                    onClick={() => setShift(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {shift !== 'none' && (
              <label className="ck" style={{ borderTop: 0, marginBottom: 14 }}>
                <input type="checkbox" checked={holidays} onChange={() => setHolidays(!holidays)} />
                <span className="t">
                  Учитывать праздники
                  <small>
                    по производственному календарю РФ; выключи, если работодатель сдвигает только с
                    выходных
                  </small>
                </span>
              </label>
            )}
          </>
        )}

        {next.length > 0 && (
          <div className="field">
            <span>Применить с</span>
            <div className="chips" style={{ margin: 0 }}>
              {next.map((p) => (
                <button
                  key={p.key}
                  className={`chip num${p.start === from ? ' on' : ''}`}
                  onClick={() => setFrom(p.start)}
                >
                  {ddmm(p.start)}
                </button>
              ))}
            </div>
            <p className="muted" style={{ fontSize: 12, margin: '6px 4px 0' }}>
              Прошлые периоды и их планы не изменятся
            </p>
          </div>
        )}
      </section>

      {preview.length > 0 && (
        <section className="sec">
          <div className="sec-h">
            <span>Ближайшие периоды</span>
          </div>
          <div className="preview num">
            {preview.map((p) => (
              <div key={p.key}>
                <span>
                  {ddmm(p.start)} – {ddmm(p.end)}
                  {p.shifted && (
                    <small className="shifted">
                      {' '}
                      ↩ {ddmm(p.key)} {weekday(p.key)}
                    </small>
                  )}
                </span>
                <small>{daysInclusive(p.start, p.end)} дн</small>
              </div>
            ))}
            <small>
              {freq === 'calendarMonth' || shift === 'none'
                ? 'Выплата всегда в указанный день'
                : holidays
                  ? 'С учётом праздников по производственному календарю'
                  : 'Сдвиг только с выходных, праздники не учитываются'}
            </small>
          </div>
        </section>
      )}

      <section className="sec">
        <button className="btn" disabled={invalid || save.isPending} onClick={() => save.mutate()}>
          Сохранить
        </button>
      </section>
    </>
  );
}
