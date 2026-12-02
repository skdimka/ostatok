import { dayOfWeek, type ISODate } from './dates.js';

/** Источник нерабочих дней: выходные, праздники и переносы. */
export interface WorkCalendar {
  isDayOff(date: ISODate): boolean;
}

/** Только суббота и воскресенье. */
export const weekendsOnly: WorkCalendar = {
  isDayOff: (date) => {
    const dow = dayOfWeek(date);
    return dow === 0 || dow === 6;
  },
};

/**
 * Производственный календарь: выходные + праздники, кроме рабочих суббот/воскресений из переносов.
 * Данные берутся из БД (таблица Holiday), здесь — только логика.
 */
export function productionCalendar(
  holidays: Iterable<ISODate>,
  workingWeekends: Iterable<ISODate> = [],
): WorkCalendar {
  const off = new Set(holidays);
  const on = new Set(workingWeekends);
  return {
    isDayOff: (date) => {
      if (on.has(date)) return false;
      return off.has(date) || weekendsOnly.isDayOff(date);
    },
  };
}
