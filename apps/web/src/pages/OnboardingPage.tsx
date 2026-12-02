import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { daysInclusive } from '@ostatok/core';
import type { ScheduleInput } from '@ostatok/shared';
import { ApiError } from '../api/client';
import { useOnboarding, useSchedule } from '../api/hooks';
import { ddmm, formatRub, localToday, parseRub, weekday } from '../lib/format';
import { previewPeriods } from '../lib/schedule';

type Freq = 'semiMonthly' | 'monthly' | 'calendarMonth';
type Step = 'name' | 'freq' | 'days' | 'money' | 'done';

function toSchedule(
  freq: Freq,
  d1: number,
  d2: number,
  shift: boolean,
  holidays: boolean,
): ScheduleInput {
  const s = shift ? ('before' as const) : ('none' as const);
  if (freq === 'semiMonthly')
    return { kind: 'semiMonthly', day1: d1, day2: d2, shift: s, holidays };
  if (freq === 'monthly') return { kind: 'monthly', day1: d1, shift: s, holidays };
  return { kind: 'calendarMonth' };
}

const clampDay = (v: string) => Math.min(31, Math.max(1, Number(v.replace(/\D/g, '')) || 1));

export function OnboardingPage({
  budgetId,
  initialName,
}: {
  budgetId: string;
  initialName: string | null;
}) {
  const today = localToday();
  const navigate = useNavigate();
  const onboarding = useOnboarding(budgetId);
  // Праздники приходят с графиком (он ещё пустой, но календарь уже есть)
  const holidays = useSchedule(budgetId).data?.holidays;

  const [step, setStep] = useState<Step>('name');
  const [name, setName] = useState(initialName ?? '');
  const [freq, setFreq] = useState<Freq>('semiMonthly');
  const [d1, setD1] = useState(10);
  const [d2, setD2] = useState(25);
  const [shift, setShift] = useState(true);
  const [useHolidays, setUseHolidays] = useState(true);
  const [money, setMoney] = useState('');

  const steps: Step[] =
    freq === 'calendarMonth'
      ? ['name', 'freq', 'money', 'done']
      : ['name', 'freq', 'days', 'money', 'done'];
  const idx = steps.indexOf(step);
  const schedule = toSchedule(freq, d1, d2, shift, useHolidays);
  const periods = useMemo(() => {
    try {
      return previewPeriods(schedule, today, holidays);
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freq, d1, d2, shift, useHolidays, today, holidays]);

  const balance = parseRub(money);
  const valid: Record<Step, boolean> = {
    name: name.trim().length > 0,
    freq: true,
    days: freq !== 'semiMonthly' || d1 !== d2,
    money: balance !== null,
    done: true,
  };

  const next = () => {
    if (step === 'money') {
      onboarding.mutate(
        {
          name: name.trim(),
          schedule,
          balance: balance ?? 0,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        { onSuccess: () => setStep('done') },
      );
      return;
    }
    if (step === 'done') {
      navigate('/', { replace: true });
      return;
    }
    setStep(steps[idx + 1]!);
  };

  const Ask = ({ children }: { children: React.ReactNode }) => (
    <div className="ask">
      <div className="mascot">🦔</div>
      <div className="bubble">{children}</div>
    </div>
  );

  return (
    <div className="screen">
      <div className="top">
        <button
          className="close"
          aria-label="Назад"
          disabled={idx === 0 || step === 'done'}
          onClick={() => setStep(steps[idx - 1]!)}
        >
          ←
        </button>
        <div className="progress">
          <i style={{ width: `${((idx + 1) / steps.length) * 100}%` }} />
        </div>
      </div>

      <div className="step grow" key={step}>
        {step === 'name' && (
          <>
            <Ask>Привет! Я Ёж, помогу дожить до зарплаты без сюрпризов. Как тебя зовут?</Ask>
            <input
              className="input big"
              placeholder="Имя"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </>
        )}

        {step === 'freq' && (
          <>
            <Ask>{name.trim()}, как часто приходит зарплата?</Ask>
            {(
              [
                ['monthly', '📅', 'Раз в месяц', ''],
                ['semiMonthly', '📅', 'Два раза в месяц', 'аванс и зарплата'],
                ['calendarMonth', '🗓', 'Считаю по месяцам', 'с 1-го по последнее число'],
              ] as const
            ).map(([k, ico, t, sub]) => (
              <button
                key={k}
                className={`option ${freq === k ? 'on' : ''}`}
                onClick={() => setFreq(k)}
              >
                <span style={{ fontSize: 24 }}>{ico}</span>
                <div>
                  {t}
                  {sub && <small>{sub}</small>}
                </div>
              </button>
            ))}
          </>
        )}

        {step === 'days' && (
          <>
            <Ask>
              {freq === 'semiMonthly'
                ? 'В какие дни приходят деньги?'
                : 'В какой день приходит зарплата?'}
            </Ask>
            <div
              className="row"
              style={{ justifyContent: 'center', fontSize: 18, marginBottom: 14 }}
            >
              <input
                className="input day num"
                inputMode="numeric"
                value={d1}
                onChange={(e) => setD1(clampDay(e.target.value))}
              />
              {freq === 'semiMonthly' && (
                <>
                  и
                  <input
                    className="input day num"
                    inputMode="numeric"
                    value={d2}
                    onChange={(e) => setD2(clampDay(e.target.value))}
                  />
                </>
              )}
              числа
            </div>
            {!valid.days && <p className="error center">Дни не должны совпадать</p>}
            <div className="row" style={{ padding: '6px 4px 14px', fontSize: 15 }}>
              <span>
                Если выпадает на выходной
                <br />
                <small className="muted">по ТК РФ — в рабочий день перед ним</small>
              </span>
              <button className={`chip ${shift ? 'on' : ''}`} onClick={() => setShift(!shift)}>
                {shift ? '● раньше' : 'не сдвигать'}
              </button>
            </div>
            {shift && (
              <div className="row" style={{ padding: '0 4px 14px', fontSize: 15 }}>
                <span>
                  И с праздников тоже
                  <br />
                  <small className="muted">по производственному календарю</small>
                </span>
                <button
                  className={`chip ${useHolidays ? 'on' : ''}`}
                  onClick={() => setUseHolidays(!useHolidays)}
                >
                  {useHolidays ? '● да' : 'нет'}
                </button>
              </div>
            )}
            {valid.days && (
              <div className="preview num">
                {periods.map((p) => (
                  <div key={p.key}>
                    <span>
                      {ddmm(p.start)} – {ddmm(p.end)}{' '}
                      {p.shifted && (
                        <small className="shifted">
                          ↩ {ddmm(p.key)} {weekday(p.key)}
                        </small>
                      )}
                    </span>
                    <small>{p.days} дн</small>
                  </div>
                ))}
                <small>Праздники учтём по производственному календарю</small>
              </div>
            )}
          </>
        )}

        {step === 'money' && (
          <>
            <Ask>Сколько у тебя сейчас на карте? Можно примерно — потом сверим 😉</Ask>
            <input
              className="input big num"
              inputMode="decimal"
              placeholder="0 ₽"
              autoFocus
              value={money}
              onChange={(e) => setMoney(e.target.value)}
            />
            {money && balance === null && (
              <p className="error center">Введите сумму, например 12 501,50</p>
            )}
            {onboarding.error instanceof ApiError && (
              <p className="error center">{onboarding.error.message}</p>
            )}
          </>
        )}

        {step === 'done' && onboarding.data?.current && (
          <div className="center" style={{ paddingTop: 30 }}>
            <div
              className="mascot"
              style={{ width: 120, height: 120, fontSize: 76, margin: '0 auto 18px' }}
            >
              🦔
            </div>
            <h2 style={{ fontSize: 26, margin: '0 0 8px', fontWeight: 900 }}>
              Готово, {name.trim()}! 🎉
            </h2>
            <p className="muted">Твой первый период</p>
            <p className="num" style={{ fontSize: 24, fontWeight: 900, margin: '4px 0' }}>
              {ddmm(onboarding.data.current.start)} – {ddmm(onboarding.data.current.end)}
            </p>
            <p className="muted">
              осталось {daysInclusive(today, onboarding.data.current.end)} дн. · на карте{' '}
              {formatRub(balance ?? 0)}
            </p>
          </div>
        )}
      </div>

      <button className="btn" disabled={!valid[step] || onboarding.isPending} onClick={next}>
        {step === 'done' ? 'Поехали' : step === 'money' ? 'Готово' : 'Продолжить'}
      </button>
    </div>
  );
}
