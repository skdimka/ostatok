import { describe, expect, it } from 'vitest';
import { productionCalendar } from './calendar.js';
import {
  actualPayday,
  nominalPaydays,
  periodAt,
  periodsBetween,
  upcomingPeriods,
  type ScheduleVersion,
} from './periods.js';

const twoSalaries: ScheduleVersion[] = [
  {
    schedule: { kind: 'semiMonthly', days: [10, 25] },
    shift: 'before',
    effectiveFrom: '2026-01-01',
  },
];

describe('nominalPaydays', () => {
  it('31-е число в коротком месяце становится последним днём', () => {
    expect(nominalPaydays({ kind: 'monthly', day: 31 }, 2027, 2)).toEqual(['2027-02-28']);
    expect(nominalPaydays({ kind: 'monthly', day: 31 }, 2028, 2)).toEqual(['2028-02-29']);
    expect(nominalPaydays({ kind: 'monthly', day: 31 }, 2026, 4)).toEqual(['2026-04-30']);
  });

  it('дни двух выплат сортируются', () => {
    expect(nominalPaydays({ kind: 'semiMonthly', days: [25, 10] }, 2026, 11)).toEqual([
      '2026-11-10',
      '2026-11-25',
    ]);
  });
});

describe('actualPayday', () => {
  it('суббота → пятница (10.10.2026)', () => {
    expect(actualPayday('2026-10-10', 'before')).toBe('2026-10-09');
  });

  it('воскресенье → пятница (25.10.2026)', () => {
    expect(actualPayday('2026-10-25', 'before')).toBe('2026-10-23');
  });

  it('рабочий день не сдвигается', () => {
    expect(actualPayday('2026-11-25', 'before')).toBe('2026-11-25');
  });

  it('сдвиг вперёд и без сдвига', () => {
    expect(actualPayday('2026-10-10', 'after')).toBe('2026-10-12');
    expect(actualPayday('2026-10-10', 'none')).toBe('2026-10-10');
  });

  it('праздники: перескакивает через каникулы к последнему рабочему дню', () => {
    const holidays = [
      '2027-01-01',
      '2027-01-04',
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
      '2027-01-08',
    ];
    expect(actualPayday('2027-01-10', 'before', productionCalendar(holidays))).toBe('2026-12-31');
  });

  it('рабочая суббота по переносу — выплата в неё', () => {
    const cal = productionCalendar([], ['2026-10-10']);
    expect(actualPayday('2026-10-10', 'before', cal)).toBe('2026-10-10');
  });
});

describe('periodAt', () => {
  it('30.11.2026 → период 25.11 – 09.12 (как в таблице)', () => {
    expect(periodAt(twoSalaries, '2026-11-30')).toEqual({
      key: '2026-11-25',
      start: '2026-11-25',
      end: '2026-12-09',
      days: 15,
      shifted: false,
    });
  });

  it('сдвинутый период: ключ — номинальная дата, начало — пятница', () => {
    expect(periodAt(twoSalaries, '2026-10-20')).toEqual({
      key: '2026-10-10',
      start: '2026-10-09',
      end: '2026-10-22',
      days: 14,
      shifted: true,
    });
  });

  it('периоды разной длины: 23.10 – 09.11 = 18 дней', () => {
    expect(periodAt(twoSalaries, '2026-11-01')).toMatchObject({
      start: '2026-10-23',
      end: '2026-11-09',
      days: 18,
    });
  });

  it('ручная поправка: ЗП пришла раньше', () => {
    const overrides = new Map([['2026-12-10', '2026-12-08']]);
    expect(periodAt(twoSalaries, '2026-12-08', { overrides })).toMatchObject({
      key: '2026-12-10',
      start: '2026-12-08',
      shifted: true,
    });
    expect(periodAt(twoSalaries, '2026-12-01', { overrides }).end).toBe('2026-12-07');
  });

  it('дата раньше начала графика — ошибка', () => {
    expect(() => periodAt(twoSalaries, '2025-06-01')).toThrow();
  });
});

describe('periodsBetween', () => {
  it('периоды идут без разрывов и пересечений', () => {
    const list = periodsBetween(twoSalaries, '2026-02-01', '2026-12-31');
    for (let i = 1; i < list.length; i++) {
      const prevEnd = new Date(list[i - 1]!.end);
      prevEnd.setUTCDate(prevEnd.getUTCDate() + 1);
      expect(list[i]!.start).toBe(prevEnd.toISOString().slice(0, 10));
    }
  });

  it('смена графика: с 2027 одна ЗП 10-го, прошлые периоды не меняются', () => {
    const versions: ScheduleVersion[] = [
      ...twoSalaries,
      { schedule: { kind: 'monthly', day: 10 }, shift: 'before', effectiveFrom: '2027-01-01' },
    ];
    const list = periodsBetween(versions, '2026-12-01', '2027-03-01');
    expect(list.map((p) => [p.key, p.start, p.end])).toEqual([
      ['2026-11-25', '2026-11-25', '2026-12-09'],
      ['2026-12-10', '2026-12-10', '2026-12-24'],
      ['2026-12-25', '2026-12-25', '2027-01-07'],
      ['2027-01-10', '2027-01-08', '2027-02-09'],
      ['2027-02-10', '2027-02-10', '2027-03-09'],
    ]);
  });

  it('календарный месяц не сдвигается на рабочий день', () => {
    const versions: ScheduleVersion[] = [
      { schedule: { kind: 'calendarMonth' }, shift: 'before', effectiveFrom: '2026-01-01' },
    ];
    expect(periodAt(versions, '2026-11-15')).toMatchObject({
      start: '2026-11-01',
      end: '2026-11-30',
      shifted: false,
    });
  });
});

describe('upcomingPeriods', () => {
  it('текущий и три следующих', () => {
    expect(
      upcomingPeriods(twoSalaries, '2026-11-30', 4).map((p) => `${p.start}..${p.end}`),
    ).toEqual([
      '2026-11-25..2026-12-09',
      '2026-12-10..2026-12-24',
      '2026-12-25..2027-01-07',
      '2027-01-08..2027-01-24',
    ]);
  });
});
