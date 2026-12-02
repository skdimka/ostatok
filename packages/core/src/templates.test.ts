import { describe, expect, it } from 'vitest';
import type { Period } from './periods.js';
import { templateShare } from './templates.js';

const p = (key: string, days = 15): Period => ({ key, start: key, end: key, days, shifted: false });
const dec = ['2026-12-10', '2026-12-25'];

describe('templateShare', () => {
  it('в месяц поровну на две ЗП; нечётные копейки — в первый', () => {
    const t = { recurrence: 'month' as const, amount: 2_600_001 };
    expect(templateShare(t, p('2026-12-10'), dec)).toBe(1_300_001);
    expect(templateShare(t, p('2026-12-25'), dec)).toBe(1_300_000);
  });

  it('в месяц — целиком в первый или во второй период', () => {
    expect(
      templateShare({ recurrence: 'month', amount: 63_000, split: 'second' }, p('2026-12-10'), dec),
    ).toBe(0);
    expect(
      templateShare({ recurrence: 'month', amount: 63_000, split: 'second' }, p('2026-12-25'), dec),
    ).toBe(63_000);
    expect(
      templateShare({ recurrence: 'month', amount: 40_000, split: 'first' }, p('2026-12-10'), dec),
    ).toBe(40_000);
  });

  it('своё деление: 18 000 в первый, остальное во второй', () => {
    const t = {
      recurrence: 'month' as const,
      amount: 2_600_000,
      split: 'custom' as const,
      firstAmount: 1_800_000,
    };
    expect(templateShare(t, p('2026-12-10'), dec)).toBe(1_800_000);
    expect(templateShare(t, p('2026-12-25'), dec)).toBe(800_000);
    // одна ЗП в месяц — вся сумма, как бы ни делили
    expect(templateShare(t, p('2026-12-10'), ['2026-12-10'])).toBe(2_600_000);
  });

  it('одна ЗП в месяц — вся сумма', () => {
    expect(
      templateShare({ recurrence: 'month', amount: 100, split: 'second' }, p('2026-12-10'), [
        '2026-12-10',
      ]),
    ).toBe(100);
  });

  it('в день — по числу дней периода', () => {
    expect(templateShare({ recurrence: 'day', amount: 10_000 }, p('2026-12-10', 15), dec)).toBe(
      150_000,
    );
  });

  it('в год — в первый период нужного месяца', () => {
    const t = { recurrence: 'year' as const, amount: 180_000, month: 10 };
    expect(templateShare(t, p('2026-10-10'), ['2026-10-10', '2026-10-25'])).toBe(180_000);
    expect(templateShare(t, p('2026-10-25'), ['2026-10-10', '2026-10-25'])).toBe(0);
    expect(templateShare(t, p('2026-12-10'), dec)).toBe(0);
  });
});
