import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTimeZone, SystemClock } from './clock';

describe('SystemClock', () => {
  afterEach(() => vi.useRealTimers());

  it('«сегодня» зависит от пояса: 00:30 в Томске — ещё вчера в Москве и UTC', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T17:30:00Z')); // Томск UTC+7 → 01.12 00:30
    const clock = new SystemClock();
    expect(clock.today('Asia/Tomsk')).toBe('2026-12-01');
    expect(clock.today('Europe/Moscow')).toBe('2026-11-30');
    expect(clock.today('UTC')).toBe('2026-11-30');
  });

  it('проверка имени пояса', () => {
    expect(isTimeZone('Asia/Tomsk')).toBe(true);
    expect(isTimeZone('Mars/Base')).toBe(false);
  });
});
