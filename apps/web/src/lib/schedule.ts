import {
  addMonths,
  parseISODate,
  periodsBetween,
  productionCalendar,
  type PeriodOptions,
  toISODate,
  upcomingPeriods,
  type Schedule,
  type ScheduleVersion,
} from '@ostatok/core';
import type { ScheduleInput, ScheduleResponse } from '@ostatok/shared';

export function toCoreSchedule(s: ScheduleInput): Schedule {
  if (s.kind === 'semiMonthly') return { kind: 'semiMonthly', days: [s.day1, s.day2] };
  if (s.kind === 'monthly') return { kind: 'monthly', day: s.day1 };
  return { kind: 'calendarMonth' };
}

export function toCoreVersion(s: ScheduleInput, effectiveFrom: string): ScheduleVersion {
  return {
    schedule: toCoreSchedule(s),
    shift: s.kind === 'calendarMonth' ? 'none' : (s.shift ?? 'before'),
    effectiveFrom,
  };
}

type Holidays = ScheduleResponse['holidays'];

/** Календарь из праздников, которые отдаёт сервер. */
export { holidaysFor };

export function calendarOptions(holidays: Holidays = []): PeriodOptions {
  return {
    calendar: productionCalendar(
      holidays.filter((h) => !h.isWorkday).map((h) => h.date),
      holidays.filter((h) => h.isWorkday).map((h) => h.date),
    ),
  };
}

/** Праздники учитываются, если в графике не выключены. */
const holidaysFor = (s: ScheduleInput | undefined, holidays: Holidays = []) =>
  s && s.kind !== 'calendarMonth' && s.holidays === false ? [] : holidays;

/** Превью ближайших периодов тем же кодом, что и на сервере. */
export function previewPeriods(s: ScheduleInput, today: string, holidays?: Holidays, count = 4) {
  const { year, month } = parseISODate(today);
  const from = addMonths(year, month, -2);
  return upcomingPeriods(
    [toCoreVersion(s, toISODate(from.year, from.month, 1))],
    today,
    count,
    calendarOptions(holidaysFor(s, holidays)),
  );
}

/** Сколько периодов с сегодняшнего до даты (включительно) — по графику бюджета. */
export function periodsUntil(schedule: ScheduleResponse, today: string, to: string): number {
  if (to < today || schedule.versions.length === 0) return 0;
  const versions = schedule.versions.map((v) => toCoreVersion(v.schedule, v.effectiveFrom));
  const last = schedule.versions.at(-1)?.schedule;
  return periodsBetween(versions, today, to, calendarOptions(holidaysFor(last, schedule.holidays)))
    .length;
}
