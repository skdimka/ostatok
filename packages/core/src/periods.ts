import { weekendsOnly, type WorkCalendar } from './calendar.js';
import {
  addDays,
  addMonths,
  daysInclusive,
  daysInMonth,
  parseISODate,
  toISODate,
  type ISODate,
} from './dates.js';

export type Schedule =
  | { kind: 'monthly'; day: number }
  | { kind: 'semiMonthly'; days: [number, number] }
  | { kind: 'calendarMonth' };

/** Куда сдвигать день выплаты, если он нерабочий. По ст. 136 ТК РФ — 'before'. */
export type PaydayShift = 'before' | 'after' | 'none';

/** Версия графика: действует для номинальных дат выплаты начиная с effectiveFrom. */
export interface ScheduleVersion {
  schedule: Schedule;
  shift: PaydayShift;
  effectiveFrom: ISODate;
}

export interface Period {
  /** Номинальная дата выплаты, открывающей период. К ней привязан план. */
  key: ISODate;
  /** Фактическое начало (с учётом сдвига или ручной поправки). */
  start: ISODate;
  end: ISODate;
  days: number;
  /** Начало отличается от номинальной даты. */
  shifted: boolean;
}

export interface PeriodOptions {
  calendar?: WorkCalendar;
  /** Ручные поправки: номинальная дата → фактическая дата выплаты. */
  overrides?: ReadonlyMap<ISODate, ISODate>;
}

interface Payday {
  nominal: ISODate;
  actual: ISODate;
}

function payDaysOf(schedule: Schedule): number[] {
  switch (schedule.kind) {
    case 'monthly':
      return [schedule.day];
    case 'semiMonthly':
      return [...schedule.days].sort((a, b) => a - b);
    case 'calendarMonth':
      return [1];
  }
}

function validateSchedule(schedule: Schedule): void {
  for (const d of payDaysOf(schedule)) {
    if (!Number.isInteger(d) || d < 1 || d > 31) throw new Error(`День выплаты вне 1..31: ${d}`);
  }
  if (schedule.kind === 'semiMonthly' && schedule.days[0] === schedule.days[1]) {
    throw new Error('Два дня выплаты не могут совпадать');
  }
}

/** Номинальные даты выплат в месяце. 31-е в коротком месяце становится последним днём. */
export function nominalPaydays(schedule: Schedule, year: number, month: number): ISODate[] {
  const last = daysInMonth(year, month);
  return payDaysOf(schedule).map((d) => toISODate(year, month, Math.min(d, last)));
}

/** Фактическая дата выплаты с учётом сдвига с нерабочего дня. */
export function actualPayday(
  nominal: ISODate,
  shift: PaydayShift,
  calendar: WorkCalendar = weekendsOnly,
): ISODate {
  if (shift === 'none') return nominal;
  const step = shift === 'before' ? -1 : 1;
  let date = nominal;
  for (let i = 0; calendar.isDayOff(date); i++) {
    if (i > 31) throw new Error(`Не найден рабочий день рядом с ${nominal}`);
    date = addDays(date, step);
  }
  return date;
}

function sortedVersions(versions: readonly ScheduleVersion[]): ScheduleVersion[] {
  if (versions.length === 0) throw new Error('Нужна хотя бы одна версия графика');
  versions.forEach((v) => validateSchedule(v.schedule));
  return [...versions].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
}

function versionFor(versions: ScheduleVersion[], nominal: ISODate): ScheduleVersion | undefined {
  let found: ScheduleVersion | undefined;
  for (const v of versions) if (v.effectiveFrom <= nominal) found = v;
  return found;
}

function paydaysAround(
  versions: ScheduleVersion[],
  from: ISODate,
  to: ISODate,
  options: PeriodOptions,
): Payday[] {
  const calendar = options.calendar ?? weekendsOnly;
  const a = parseISODate(from);
  const b = parseISODate(to);
  // Запас по месяцу с каждой стороны: период может начаться в прошлом месяце и закончиться в следующем.
  let cursor = addMonths(a.year, a.month, -2);
  const stop = addMonths(b.year, b.month, 2);
  const result: Payday[] = [];

  while (cursor.year * 12 + cursor.month <= stop.year * 12 + stop.month) {
    // Все версии могут дать даты в этом месяце; оставляем те, что принадлежат действующей версии.
    for (const v of versions) {
      for (const nominal of nominalPaydays(v.schedule, cursor.year, cursor.month)) {
        if (versionFor(versions, nominal) !== v) continue;
        const shift = v.schedule.kind === 'calendarMonth' ? 'none' : v.shift;
        const actual = options.overrides?.get(nominal) ?? actualPayday(nominal, shift, calendar);
        result.push({ nominal, actual });
      }
    }
    cursor = addMonths(cursor.year, cursor.month, 1);
  }

  const unique = new Map(result.map((p) => [p.nominal, p]));
  return [...unique.values()].sort((x, y) => x.actual.localeCompare(y.actual));
}

/** Периоды, пересекающиеся с отрезком [from, to]. */
export function periodsBetween(
  versions: readonly ScheduleVersion[],
  from: ISODate,
  to: ISODate,
  options: PeriodOptions = {},
): Period[] {
  if (from > to) throw new Error(`from (${from}) позже to (${to})`);
  const paydays = paydaysAround(sortedVersions(versions), from, to, options);
  const periods: Period[] = [];
  for (let i = 0; i < paydays.length - 1; i++) {
    const cur = paydays[i]!;
    const next = paydays[i + 1]!;
    const end = addDays(next.actual, -1);
    if (end < from || cur.actual > to) continue;
    periods.push({
      key: cur.nominal,
      start: cur.actual,
      end,
      days: daysInclusive(cur.actual, end),
      shifted: cur.actual !== cur.nominal,
    });
  }
  return periods;
}

/** Период, в который попадает дата. */
export function periodAt(
  versions: readonly ScheduleVersion[],
  date: ISODate,
  options: PeriodOptions = {},
): Period {
  const period = periodsBetween(versions, date, date, options)[0];
  if (!period) throw new Error(`Нет периода для ${date}: график начинается позже`);
  return period;
}

/** Текущий период и следующие count−1 — для превью в настройках и онбординге. */
export function upcomingPeriods(
  versions: readonly ScheduleVersion[],
  today: ISODate,
  count: number,
  options: PeriodOptions = {},
): Period[] {
  const current = periodAt(versions, today, options);
  // Каждый период не длиннее ~2 месяцев (с учётом сдвигов), берём отрезок с запасом.
  const horizon = addDays(current.start, 62 * count);
  return periodsBetween(versions, current.start, horizon, options).slice(0, count);
}
