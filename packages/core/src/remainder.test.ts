import { describe, expect, it } from 'vitest';
import { periodSummary } from './remainder.js';

const rub = (r: number) => r * 100;

// Демо-период: 10 категорий, часть с перерасходом
const expenses = [
  { plan: rub(15_000), fact: rub(10_000) }, // Жильё
  { plan: rub(8_000), fact: rub(6_000) }, // Кредиты
  { plan: rub(600), fact: rub(601) }, // Связь — перерасход 1
  { plan: rub(14_000), fact: rub(9_200) }, // Еда
  { plan: rub(4_000), fact: rub(5_500) }, // Транспорт — перерасход
  { plan: rub(2_000), fact: rub(2_200) }, // Здоровье — перерасход
  { plan: rub(2_000), fact: rub(2_700) }, // Подарки — перерасход
  { plan: rub(3_000), fact: 0 }, // Досуг
  { plan: rub(1_500), fact: 0 }, // Уход и покупки
  { plan: rub(5_000), fact: rub(3_000) }, // Накопления
];

describe('periodSummary', () => {
  const s = periodSummary({
    money: rub(12_700),
    expenses,
    incomes: [
      { plan: rub(45_000), fact: rub(45_000), guaranteed: true },
      { plan: rub(10_000), fact: rub(5_500), guaranteed: false },
    ],
  });

  it('остаток = деньги − неоплаченное: −5 600', () => {
    expect(s.toPay).toBe(rub(18_300));
    expect(s.remainder).toBe(rub(-5_600));
  });

  it('перерасход не уменьшает долг по другим статьям', () => {
    expect(s.overspend).toBe(rub(1 + 1_500 + 200 + 700));
  });

  it('переменный доход — цель: даже с ней не хватит 1 100', () => {
    expect(s.expectedIncome).toBe(0);
    expect(s.variableIncomeLeft).toBe(rub(4_500));
    expect(s.remainderIfAllMet).toBe(rub(-1_100));
  });

  it('ожидаемая зарплата учитывается отдельно, не в главном числе', () => {
    const r = periodSummary({
      money: rub(1_000),
      expenses: [{ plan: rub(5_000), fact: 0 }],
      incomes: [{ plan: rub(45_000), fact: 0, guaranteed: true }],
    });
    expect(r.remainder).toBe(rub(-4_000));
    expect(r.remainderWithExpected).toBe(rub(41_000));
  });

  it('оплата по плану не меняет остаток', () => {
    const before = periodSummary({ money: rub(10_000), expenses: [{ plan: rub(3_000), fact: 0 }] });
    const after = periodSummary({
      money: rub(7_000),
      expenses: [{ plan: rub(3_000), fact: rub(3_000) }],
    });
    expect(after.remainder).toBe(before.remainder);
  });

  it('суммы только в целых копейках', () => {
    expect(() => periodSummary({ money: 10.5, expenses: [] })).toThrow();
  });
});

describe('временные деньги (рассрочка)', () => {
  it('не входят ни в «ожидается», ни в цель по переменному доходу', () => {
    const r = periodSummary({
      money: 10_000,
      expenses: [],
      incomes: [
        { plan: 5_000, fact: 0, guaranteed: true },
        { plan: 3_000, fact: 0, guaranteed: false },
        { plan: 20_000, fact: 0, guaranteed: false, earning: false },
      ],
    });
    expect(r.expectedIncome).toBe(5_000);
    expect(r.variableIncomeLeft).toBe(3_000);
    expect(r.remainderIfAllMet).toBe(18_000);
  });
});
