/**
 * Расчёт «Остатка» периода. Все суммы — в копейках (целые числа).
 *
 * Остаток = Деньги сейчас − Осталось оплатить по плану,
 * где «осталось оплатить» = Σ max(план − факт, 0) по строкам плана:
 * перерасход по одной статье не уменьшает долг по другой.
 */

export interface PlanLine {
  plan: number;
  fact: number;
}

export interface IncomeLine extends PlanLine {
  /** Зарплата, премия — «ожидается». Подработка, кэшбэк — план как цель. */
  guaranteed: boolean;
  /**
   * false — временные деньги (рассрочка, займ): не заработок. Учитываются только
   * когда пришли на счёт (в «Деньгах»), в «ожидается» и цели не входят.
   */
  earning?: boolean;
}

export interface SummaryInput {
  /** Сумма балансов счетов, учитываемых в остатке. */
  money: number;
  expenses: readonly PlanLine[];
  incomes?: readonly IncomeLine[];
}

export interface PeriodSummary {
  money: number;
  plannedExpenses: number;
  spent: number;
  toPay: number;
  overspend: number;
  /** Главное число: сколько не хватает (< 0) или свободно сверх плана (≥ 0). */
  remainder: number;
  /** Ещё не пришедший гарантированный доход. */
  expectedIncome: number;
  /** Остаток, если придёт весь гарантированный доход. */
  remainderWithExpected: number;
  /** Сколько осталось до цели по переменному доходу. */
  variableIncomeLeft: number;
  /** Остаток, если придёт и гарантированный доход, и цель по переменному. */
  remainderIfAllMet: number;
}

function assertKopecks(value: number, name: string): void {
  if (!Number.isSafeInteger(value))
    throw new Error(`${name} должно быть целым числом копеек: ${value}`);
}

const left = (l: PlanLine) => Math.max(l.plan - l.fact, 0);
const over = (l: PlanLine) => Math.max(l.fact - l.plan, 0);
const sum = <T>(items: readonly T[], f: (x: T) => number) => items.reduce((s, x) => s + f(x), 0);

export function periodSummary({ money, expenses, incomes = [] }: SummaryInput): PeriodSummary {
  assertKopecks(money, 'money');
  for (const l of [...expenses, ...incomes]) {
    assertKopecks(l.plan, 'plan');
    assertKopecks(l.fact, 'fact');
  }

  const toPay = sum(expenses, left);
  const remainder = money - toPay;
  const earned = incomes.filter((i) => i.earning !== false);
  const expectedIncome = sum(
    earned.filter((i) => i.guaranteed),
    left,
  );
  const variableIncomeLeft = sum(
    earned.filter((i) => !i.guaranteed),
    left,
  );

  return {
    money,
    plannedExpenses: sum(expenses, (l) => l.plan),
    spent: sum(expenses, (l) => l.fact),
    toPay,
    overspend: sum(expenses, over),
    remainder,
    expectedIncome,
    remainderWithExpected: remainder + expectedIncome,
    variableIncomeLeft,
    remainderIfAllMet: remainder + expectedIncome + variableIncomeLeft,
  };
}
