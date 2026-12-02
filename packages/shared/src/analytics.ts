export interface AnalyticsResponse {
  /** Последние периоды по порядку, текущий — последний. */
  periods: {
    key: string;
    start: string;
    end: string;
    income: number;
    expense: number;
    current: boolean;
  }[];
  /** Куда ушли деньги за календарный месяц. */
  month: {
    month: string;
    income: number;
    expense: number;
    categories: { categoryId: string; name: string; icon: string | null; amount: number }[];
  };
  /** Категория стабильно выше плана — предложить честный план. */
  insight: {
    categoryId: string;
    name: string;
    plan: number;
    avgFact: number;
    suggested: number;
    periods: number;
  } | null;
  habits: {
    /** Доля дохода, ушедшая в цели и на накопительные счета, за показанные периоды. */
    savingsRate: number | null;
    streak: number;
    /** Доля строк плана прошлого периода, где факт не вышел за план. */
    planAccuracy: number | null;
    /** Средняя разница при сверке (по модулю), копейки. */
    unaccounted: number | null;
  };
}
