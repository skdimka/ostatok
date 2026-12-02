import { addDays, type ISODate } from './dates.js';

/**
 * Серия: сколько дней подряд были записи. Если сегодня ещё не записывал,
 * серия не сгорает до конца дня — считаем от вчера.
 */
export function streak(days: ReadonlySet<ISODate>, today: ISODate): number {
  let d = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(d)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}
