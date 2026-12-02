import { describe, expect, it } from 'vitest';
import { parseAmount, parseBudgetSheet, type Cell, type Sheets } from './budget-sheet';

/** Таблица в формате «Бюджета», урезанная до нескольких строк. */
export function sampleSheets(): Sheets {
  return new Map<string, Cell[][]>([
    [
      'Статьи',
      [
        ['Жильё', 'Еда', 'Авто'],
        ['Квартира', 'Еда', 'Бензин'],
        ['Ком. услуги — Вода', 'Кафе', null],
      ],
    ],
    [
      'Расходы',
      [
        ['Дата', 'Категория', 'Статья', 'Название', 'Стоимость'],
        ['9 октября', 'Еда', 'Еда', 'ярче', '280'],
        ['10 октября', 'Жильё', 'Квартира', null, 26000],
        ['11 октября', 'Налоги', 'Налоги', 'авто', '1 800'],
        [null, null, null, null, null],
        ['30 декабря', 'Еда', 'Кафе', 'кофе', '527,64'],
        ['3 января', 'Авто', 'Мойка', null, '570'],
        ['5 января', 'Еда', 'Еда', 'без суммы', null],
      ],
    ],
    [
      'Доходы',
      [
        ['Дата', 'Тип', 'Комментарий', 'Сумма'],
        ['9 октября', 'Зарплата', null, '38500,5'],
        ['12 октября', 'Кэшбек', 'банк', 602],
      ],
    ],
    [
      'Периоды',
      [
        ['Период', 'Год', 'Начало', 'Конец'],
        ['10/10', '2026', '09.10.2026', '22.10.2026'],
        ['23/10', '2026', '23.10.2026', '09.11.2026'],
        ['10/01', '2027', '10.01.2027', '24.01.2027'],
      ],
    ],
    [
      '2026',
      [
        ['Категория', 'Статья', '10/10 план', '10/10 факт', '23/10 план', '23/10 факт'],
        ['Жильё', 'Квартира', 26000, 26000, 13000, 2000],
        ['Еда', 'Еда', '5000', '11499,11', 9000, null],
        [],
        ['Рассрочки (взято в долг — не заработок)', null, null, 0],
        ['Зарплата', null, 41500, 38500.5, 40000],
        ['Премия, подработка, другое', null, null, 19183.61, 2000],
        ['Доход всего', null, 41500, 57684.11],
        ['Расходы', null, 42042],
      ],
    ],
    [
      '2027',
      [
        ['Категория', 'Статья', '10/01 план'],
        ['Еда', 'Кафе', 2000],
      ],
    ],
  ]);
}

describe('parseAmount', () => {
  it('числа, запятая, пробелы и ₽', () => {
    expect(parseAmount(280)).toBe(28_000);
    expect(parseAmount('527,64')).toBe(52_764);
    expect(parseAmount('3 439,52')).toBe(343_952);
    expect(parseAmount('1 445 ₽')).toBe(144_500);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });
});

describe('parseBudgetSheet', () => {
  const { doc, stats, warnings } = parseBudgetSheet(sampleSheets());

  it('категории из «Статей» в их порядке; новые из операций — в конце', () => {
    expect(doc.categories.map((c) => c.name)).toEqual(['Жильё', 'Еда', 'Авто', 'Налоги']);
    expect(doc.categories[0]).toMatchObject({ icon: '🏠', carryOver: true });
    expect(doc.categories[2]!.articles).toEqual(['Бензин', 'Мойка']);
    expect(warnings).toContain('Категории «Налоги» нет в «Статьях» — добавлю');
  });

  it('год у дат без года: после декабря идёт январь следующего года', () => {
    const dates = doc.transactions.filter((t) => t.amount < 0).map((t) => t.date);
    expect(dates).toEqual(['2026-10-09', '2026-10-10', '2026-10-11', '2026-12-30', '2027-01-03']);
  });

  it('расходы отрицательные, доходы положительные, строки без суммы пропущены', () => {
    expect(doc.transactions[0]).toMatchObject({
      amount: -28_000,
      category: 'Еда',
      article: 'Еда',
      comment: 'ярче',
    });
    expect(doc.transactions).toContainEqual(
      expect.objectContaining({ date: '2026-10-09', amount: 3_850_050, incomeType: 'Зарплата' }),
    );
    expect(warnings).toContain('«Расходы»: пропущено строк без даты или суммы — 1');
    expect(stats).toMatchObject({ expenses: 5, incomes: 2, from: '2026-10-09', to: '2027-01-03' });
  });

  it('планы: колонки «план» по дате начала периода, доходы — из строк внизу', () => {
    const byDate = Object.fromEntries(doc.plans.map((p) => [p.date, p]));
    expect(Object.keys(byDate).sort()).toEqual(['2026-10-09', '2026-10-23', '2027-01-10']);
    expect(byDate['2026-10-09']!.expenses).toEqual([
      { category: 'Жильё', article: 'Квартира', amount: 2_600_000 },
      { category: 'Еда', article: 'Еда', amount: 500_000 },
    ]);
    expect(byDate['2026-10-23']!.incomes).toEqual([
      { incomeType: 'Зарплата', amount: 4_000_000 },
      { incomeType: 'Подработка', amount: 200_000 },
    ]);
    expect(byDate['2027-01-10']!.expenses).toEqual([
      { category: 'Еда', article: 'Кафе', amount: 200_000 },
    ]);
  });

  it('типы доходов: зарплата и премия — ожидаются, остальное — цель', () => {
    const types = Object.fromEntries(doc.incomeTypes.map((t) => [t.name, t.guaranteed]));
    expect(types).toMatchObject({ Зарплата: true, Премия: true, Кэшбек: false, Подработка: false });
  });
});
