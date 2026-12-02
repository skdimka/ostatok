/**
 * Разбор таблицы «Бюджет» (Google Таблица, скачанная как .xlsx) в документ импорта.
 *
 * Листы:
 * - «Статьи»: в каждой колонке — категория (строка 1) и её статьи.
 * - «Расходы»: Дата | Категория | Статья | Название | Стоимость.
 * - «Доходы»: Дата | Тип | Комментарий | Сумма.
 * - «Периоды»: Период («10/10») | Год | Начало | Конец …
 * - Листы-годы («2026», «2027»): Категория | Статья | «10/10 план» | «10/10 факт» …,
 *   ниже — строки доходов («Зарплата», «Премия, подработка, другое», «Кэшбек»).
 *
 * Даты в «Расходах» и «Доходах» бывают без года («9 октября») — год берём
 * из первого периода и увеличиваем, когда месяц «перескакивает» назад.
 */
import type { ImportDocInput, ImportPreview } from '@ostatok/shared';

export type Cell = string | number | Date | null;
export type Sheets = Map<string, Cell[][]>;

const MONTHS = [
  'январ',
  'феврал',
  'март',
  'апрел',
  'ма',
  'июн',
  'июл',
  'август',
  'сентябр',
  'октябр',
  'ноябр',
  'декабр',
];

const ICONS: Record<string, string> = {
  накопления: '🐷',
  жильё: '🏠',
  жилье: '🏠',
  'связь и подписки': '📱',
  'кредиты и рассрочки': '💳',
  авто: '🚗',
  транспорт: '🚗',
  еда: '🛒',
  'здоровье и спорт': '💊',
  'уход и покупки': '🛍',
  досуг: '🎉',
  кошка: '🐱',
  инвестиции: '📈',
  совместное: '👫',
  благотворительность: '🤲',
  налоги: '🧾',
  подарки: '🎁',
};
/** Обязательные платежи: неоплаченное переносится в следующий период. */
const CARRY_OVER = new Set(['жильё', 'жилье', 'кредиты и рассрочки', 'связь и подписки']);
const GUARANTEED = new Set(['зарплата', 'премия']);
/** Деньги приходят, но это не заработок: в отчётах не доход. */
const NOT_EARNING = /рассрочк|займ|кредит|в долг/i;

/** Строки доходов на листах-годах → тип дохода. */
const INCOME_ROWS: [RegExp, string][] = [
  [/^зарплата/i, 'Зарплата'],
  [/^премия|подработка/i, 'Подработка'],
  [/^кэшб|^кешб/i, 'Кэшбек'],
  [/^рассрочк/i, 'Рассрочка'],
];

const text = (c: Cell | undefined): string =>
  c === null || c === undefined ? '' : c instanceof Date ? c.toISOString() : String(c).trim();
const key = (s: string) => s.trim().toLowerCase();
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** 1234.5 | «3 439,52» | «1 445 ₽» → копейки; null — не число или пусто. */
export function parseAmount(c: Cell | undefined): number | null {
  if (typeof c === 'number') return Number.isFinite(c) ? Math.round(c * 100) : null;
  const s = text(c)
    .replace(/[\s ₽]/g, '')
    .replace(',', '.');
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/** Дата из ячейки; для «9 октября» нужен год. */
function parseDate(
  c: Cell | undefined,
  year: () => number,
): { y?: number; m: number; d: number } | null {
  if (c instanceof Date) {
    return { y: c.getUTCFullYear(), m: c.getUTCMonth() + 1, d: c.getUTCDate() };
  }
  const s = key(text(c));
  let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return { y: Number(m[3]), m: Number(m[2]), d: Number(m[1]) };
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  m = s.match(/^(\d{1,2})\s+([а-яё]+)(?:\s+(\d{4}))?/);
  if (m) {
    // «ма» — май/мая; проверяем длинные основы первыми, чтобы «март» не стал маем
    const word = m[2]!;
    const idx = [...MONTHS.keys()]
      .sort((a, b) => MONTHS[b]!.length - MONTHS[a]!.length)
      .find((i) => word.startsWith(MONTHS[i]!));
    if (idx === undefined) return null;
    return { y: m[3] ? Number(m[3]) : year(), m: idx + 1, d: Number(m[1]) };
  }
  return null;
}

export function parseBudgetSheet(sheets: Sheets): ImportPreview {
  const warnings: string[] = [];
  const get = (name: string) => {
    for (const [n, rows] of sheets) if (key(n) === key(name)) return rows;
    return null;
  };

  // ── Категории и статьи ──
  const categories: ImportDocInput['categories'] = [];
  const catByKey = new Map<string, ImportDocInput['categories'][number]>();
  const addCategory = (name: string) => {
    let c = catByKey.get(key(name));
    if (!c) {
      c = {
        name,
        icon: ICONS[key(name)] ?? '📦',
        carryOver: CARRY_OVER.has(key(name)),
        articles: [],
      };
      catByKey.set(key(name), c);
      categories.push(c);
    }
    return c;
  };
  const addArticle = (category: string, article: string) => {
    const c = addCategory(category);
    const found = c.articles.find((a) => key(a) === key(article));
    if (found) return found;
    c.articles.push(article);
    return article;
  };

  const articlesSheet = get('Статьи');
  if (!articlesSheet) warnings.push('Нет листа «Статьи» — категории возьму из операций');
  else {
    const header = articlesSheet[0] ?? [];
    header.forEach((h, col) => {
      const cat = text(h);
      if (!cat) return;
      addCategory(cat);
      for (const row of articlesSheet.slice(1)) {
        const a = text(row[col]);
        if (a) addArticle(cat, a);
      }
    });
  }

  // ── Периоды: метка «10/10» + год → дата начала ──
  const periodStart = new Map<string, string>();
  let baseYear = new Date().getUTCFullYear();
  const periods = get('Периоды');
  if (periods) {
    let first = true;
    for (const row of periods.slice(1)) {
      const label = text(row[0]);
      const start = parseDate(row[2] ?? null, () => Number(text(row[1])) || baseYear);
      if (!label || !start?.y) continue;
      if (first) {
        baseYear = start.y;
        first = false;
      }
      periodStart.set(`${label}|${start.y}`, iso(start.y, start.m, start.d));
    }
  } else warnings.push('Нет листа «Периоды» — планы не импортирую');

  // ── Операции ──
  const transactions: ImportDocInput['transactions'] = [];
  const incomeTypes: ImportDocInput['incomeTypes'] = [];
  const addIncomeType = (name: string) => {
    const found = incomeTypes.find((t) => key(t.name) === key(name));
    if (found) return found.name;
    incomeTypes.push({
      name,
      guaranteed: GUARANTEED.has(key(name)),
      earning: !NOT_EARNING.test(name),
    });
    return name;
  };

  /** Год для дат без года: идём сверху вниз, месяц «назад» больше чем на полгода → новый год. */
  function yearTracker() {
    let year = baseYear;
    let prevMonth = 0;
    return (m: number, y?: number) => {
      if (y) {
        year = y;
      } else if (prevMonth && m < prevMonth - 6) year++;
      prevMonth = m;
      return year;
    };
  }

  function readOps(
    sheetName: string,
    cols: { date: number; amount: number },
    onRow: (row: Cell[], date: string, amount: number) => void,
  ) {
    const rows = get(sheetName);
    if (!rows) return warnings.push(`Нет листа «${sheetName}»`);
    const track = yearTracker();
    let skipped = 0;
    rows.slice(1).forEach((row) => {
      if (row.every((c) => !text(c))) return;
      const d = parseDate(row[cols.date] ?? null, () => NaN);
      const amount = parseAmount(row[cols.amount]);
      if (!d || !amount) return skipped++;
      const y = track(d.m, Number.isNaN(d.y) ? undefined : d.y);
      onRow(row, iso(y, d.m, d.d), amount);
    });
    if (skipped) warnings.push(`«${sheetName}»: пропущено строк без даты или суммы — ${skipped}`);
  }

  readOps('Расходы', { date: 0, amount: 4 }, (row, date, amount) => {
    const category = text(row[1]) || 'Прочее';
    if (!catByKey.has(key(category)) && articlesSheet) {
      warnings.push(`Категории «${category}» нет в «Статьях» — добавлю`);
    }
    const cat = addCategory(category).name;
    const art = text(row[2]);
    transactions.push({
      date,
      amount: -Math.abs(amount),
      category: cat,
      article: art ? addArticle(cat, art) : null,
      comment: text(row[3]).slice(0, 200) || null,
    });
  });

  readOps('Доходы', { date: 0, amount: 3 }, (row, date, amount) => {
    const type = addIncomeType(text(row[1]) || 'Другое');
    if (amount < 0) {
      warnings.push(`Отрицательный доход ${date} — пропущен`);
      return;
    }
    transactions.push({
      date,
      amount,
      incomeType: type,
      comment: text(row[2]).slice(0, 200) || null,
    });
  });

  // ── Планы с листов-годов ──
  const plans = new Map<string, ImportDocInput['plans'][number]>();
  for (const [sheetName, rows] of sheets) {
    if (!/^\d{4}$/.test(sheetName.trim())) continue;
    const year = Number(sheetName.trim());
    const header = rows[0] ?? [];
    const planCols: { col: number; date: string }[] = [];
    header.forEach((h, col) => {
      const m = text(h).match(/^(\d{1,2}\/\d{1,2})\s+план$/i);
      if (!m) return;
      const date = periodStart.get(`${m[1]}|${year}`);
      if (date) planCols.push({ col, date });
      else warnings.push(`Лист «${sheetName}»: период ${m[1]} не найден в «Периодах»`);
    });
    const plan = (date: string) => {
      let p = plans.get(date);
      if (!p) plans.set(date, (p = { date, expenses: [], incomes: [] }));
      return p;
    };

    for (const row of rows.slice(1)) {
      const a = text(row[0]);
      const b = text(row[1]);
      if (!a) continue;
      const income = INCOME_ROWS.find(([re]) => re.test(a));
      if (income && !b) {
        const type = addIncomeType(income[1]);
        for (const { col, date } of planCols) {
          const v = parseAmount(row[col]);
          if (v && v > 0) {
            const p = plan(date);
            const same = p.incomes.find((i) => i.incomeType === type);
            if (same) same.amount += v;
            else p.incomes.push({ incomeType: type, amount: v });
          }
        }
        continue;
      }
      if (!b || !catByKey.has(key(a))) continue; // итоги и служебные строки
      const cat = catByKey.get(key(a))!.name;
      const art = addArticle(cat, b);
      for (const { col, date } of planCols) {
        const v = parseAmount(row[col]);
        if (v && v > 0) plan(date).expenses.push({ category: cat, article: art, amount: v });
      }
    }
  }

  for (const t of ['Зарплата', 'Премия', 'Подработка', 'Кэшбек', 'Другое']) addIncomeType(t);

  const dates = transactions.map((t) => t.date).sort();
  const exp = transactions.filter((t) => t.amount < 0);
  const inc = transactions.filter((t) => t.amount > 0);
  return {
    doc: { categories, incomeTypes, plans: [...plans.values()], transactions },
    stats: {
      categories: categories.length,
      articles: categories.reduce((a, c) => a + c.articles.length, 0),
      expenses: exp.length,
      expensesSum: exp.reduce((a, t) => a - t.amount, 0),
      incomes: inc.length,
      incomesSum: inc.reduce((a, t) => a + t.amount, 0),
      plans: plans.size,
      from: dates[0] ?? null,
      to: dates.at(-1) ?? null,
    },
    warnings: [...new Set(warnings)],
  };
}
