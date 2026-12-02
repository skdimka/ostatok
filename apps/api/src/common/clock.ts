/** Источник «сегодня». В тестах подменяется фиксированной датой. */
export abstract class Clock {
  /** Сегодняшняя дата 'YYYY-MM-DD' в часовом поясе бюджета. */
  abstract today(timeZone?: string): string;
}

export const DEFAULT_TIME_ZONE = 'Europe/Moscow';

/** Проверка IANA-имени: «Asia/Tomsk» — да, «Mars/Base» — нет. */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export class SystemClock extends Clock {
  today(timeZone = DEFAULT_TIME_ZONE): string {
    // en-CA форматирует дату как YYYY-MM-DD
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
}
