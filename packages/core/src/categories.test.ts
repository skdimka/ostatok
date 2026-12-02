import { describe, expect, it } from 'vitest';
import { byCategory, unpaidLines } from './categories.js';
import { periodSummary } from './remainder.js';

// «Здоровье» периода 25.11: линзы 900/954, мазь 600/588, аптека без плана 0/120
const health = [
  { categoryId: 'h', articleId: 'lens', plan: 90_000, fact: 95_400 },
  { categoryId: 'h', articleId: 'cream', plan: 60_000, fact: 58_800 },
  { categoryId: 'h', articleId: null, plan: 0, fact: 12_000 },
];

describe('по категориям', () => {
  it('статьи внутри категории гасятся: осталось 0, перерасход 162 ₽', () => {
    const s = periodSummary({ money: 0, expenses: byCategory(health) });
    expect(s.toPay).toBe(0);
    expect(s.overspend).toBe(16_200);
  });

  it('неоплаченное по строкам не больше, чем по категории', () => {
    expect(unpaidLines(health)).toEqual([]);
    const lines = [
      { categoryId: 'f', articleId: 'a', plan: 1000, fact: 0 },
      { categoryId: 'f', articleId: 'b', plan: 500, fact: 800 },
    ];
    // категория: план 1500, факт 800 → осталось 700, а не 1000
    expect(unpaidLines(lines).map((l) => l.left)).toEqual([700]);
  });
});
