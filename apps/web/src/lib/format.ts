/** '25.11' из '2026-11-25' */
export const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
export const weekday = (iso: string) => WD[new Date(`${iso}T00:00:00Z`).getUTCDay()];

/** Локальная дата пользователя 'YYYY-MM-DD'. */
export function localToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** «12 501,50» → 1250150 копеек; null, если не число. */
export function parseRub(input: string): number | null {
  const s = input.replace(/\s| /g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{0,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

const SYMBOL: Record<string, string> = { RUB: '₽', KZT: '₸', USD: '$', EUR: '€' };
let symbol = '₽';

/** Валюта открытого бюджета — ставит каркас приложения при смене бюджета. */
export function setCurrency(code: string) {
  symbol = SYMBOL[code] ?? code;
}

/** Сумма в копейках (центах, тиынах) → «1 234,5 ₽». Имя историческое: валюта — бюджета. */
export function formatRub(kopecks: number): string {
  const sign = kopecks < 0 ? '−' : '';
  const rub = Math.abs(kopecks) / 100;
  // Неразрывные пробелы: «1 234 ₽» не разъезжается по строкам
  const n = rub.toLocaleString('ru-RU', { maximumFractionDigits: 2 }).replace(/\s/g, '\u00a0');
  return sign + n + '\u00a0' + symbol;
}

/** plural(5, ['операция', 'операции', 'операций']) → «операций». */
export function plural(n: number, forms: [string, string, string]): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b === 1) return forms[0];
  if (b >= 2 && b <= 4) return forms[1];
  return forms[2];
}
