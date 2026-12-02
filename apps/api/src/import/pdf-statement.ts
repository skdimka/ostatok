/**
 * Выписки в PDF. Вёрстка у банков разная, поэтому не привязываемся к колонкам:
 * текст собирается в строки (по координате y), строка операции — та, что
 * начинается с даты и содержит сумму. Строки без даты — продолжение описания.
 */
import type { ParsedStatement, StatementLine } from './statements';

const MAX_PAGES = 500;

/** Строки текста страницы: элементы с одной высотой y, слева направо. */
export async function pdfRows(buf: Buffer): Promise<string[]> {
  // pdfjs — ESM; из CommonJS загружаем динамически
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true });
  const out: string[] = [];
  try {
    const doc = await task.promise;
    // Выписка за год — десятки страниц; тысячи — подозрительный файл, не тратим на него сервер
    if (doc.numPages > MAX_PAGES) throw new Error(`слишком много страниц (${doc.numPages})`);
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      const rows = new Map<number, { x: number; s: string }[]>();
      for (const it of items) {
        if (!('str' in it) || !it.str.trim()) continue;
        // Соседние по высоте элементы (±2pt) — одна строка
        const y0 = Math.round(it.transform[5] as number);
        const y = [...rows.keys()].find((k) => Math.abs(k - y0) <= 2) ?? y0;
        const row = rows.get(y) ?? [];
        row.push({ x: it.transform[4] as number, s: it.str.trim() });
        rows.set(y, row);
      }
      for (const [, row] of [...rows].sort((a, b) => b[0] - a[0])) {
        out.push(
          row
            .sort((a, b) => a.x - b.x)
            .map((r) => r.s)
            .join('  '),
        );
      }
    }
  } finally {
    await task.destroy();
  }
  return out;
}

const DATE = /(\d{2})\.(\d{2})\.(\d{2,4})/;
/** Сумма: знак, разряды через пробел, копейки через точку или запятую, валюта. */
const AMOUNT = /([+\-−–])?\s?(\d{1,3}(?:[\s ]\d{3})*|\d+)[.,](\d{2})(?=\s*(?:₽|RUB|руб|$|\s))/g;
/** Подписи, подвал, реквизиты — описание операции на них заканчивается. */
const FOOTER = /уважением|руководител|подпис|страниц|_{5,}|исх\.|бик|инн|кпп|к\/с|лицензи/i;
const MAX_CONTINUATION = 2;
const SKIP = /отклон|отмен[её]н|не\s+проведен|declined/i;
/** Шапка и итоги — не операции. */
const NOISE =
  /^(итого|остаток|баланс|входящ|исходящ|поступлени[яй]\s+за|расход[ыо]в?\s+за|сумма\s+(поступлений|расходов))/i;

function toIso(m: RegExpMatchArray): string {
  const year = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
  return `${year}-${m[2]}-${m[1]}`;
}

/**
 * Строки текста → операции. Сумма — первая найденная в строке (сумма операции);
 * «+» — поступление, «−» или без знака — расход (так пишет Сбер).
 */
export function parsePdfRows(input: readonly string[]): ParsedStatement {
  const lines: StatementLine[] = [];
  let skipped = 0;
  let last: StatementLine | null = null;
  let continued = 0;
  const rows = mergeSplitRows(input);

  for (const raw of rows) {
    const text = raw.replace(/\s+/g, ' ').trim();
    // Номер страницы — пропускаем
    if (/^\d{1,3}$/.test(text)) continue;
    const date = text.match(new RegExp(`^${DATE.source}`));
    const amounts = [...text.matchAll(AMOUNT)];
    if (!date || !amounts.length) {
      // Продолжение описания предыдущей операции (без дат и сумм, не шапка)
      if (
        last &&
        continued < MAX_CONTINUATION &&
        text &&
        !DATE.test(text) &&
        !amounts.length &&
        !NOISE.test(text) &&
        !FOOTER.test(text) &&
        text.length < 80
      ) {
        // Под датой у банков время операции и списания — в описание не берём
        const rest = text.replace(/^(\d{2}:\d{2}(:\d{2})?\s*)+/, '').trim();
        if (rest) last.description = `${last.description} ${rest}`.trim().slice(0, 200);
        continued++;
      } else {
        last = null;
      }
      continue;
    }
    if (NOISE.test(text)) continue;
    if (SKIP.test(text)) {
      skipped++;
      last = null;
      continue;
    }
    const a = amounts[0]!;
    const rub = Number(`${a[2]!.replace(/[\s ]/g, '')}.${a[3]}`);
    const sign = a[1] === '+' ? 1 : -1;
    // Карта: «*4242», «•• 4242» или просто 4 цифры последней колонкой (Т-Банк)
    const card =
      text.match(/(?:^|\s)(?:\*{1,}|•{2,})\s?(\d{4})(?=\s|$)/)?.[1] ??
      text.match(/\s(\d{4})$/)?.[1] ??
      null;
    // Описание: убираем даты, время, суммы, валюту и номер карты
    const description = text
      .replace(new RegExp(DATE.source, 'g'), ' ')
      .replace(/\b\d{2}:\d{2}(:\d{2})?\b/g, ' ')
      .replace(AMOUNT, ' ')
      .replace(/₽|RUB|руб\.?/g, ' ')
      .replace(/(^|\s)(?:\*{1,}|•{2,})\s?\d{4}(?=\s|$)/g, ' ')
      .replace(card ? new RegExp(`\\s${card}$`) : /$^/, ' ')
      // Статус и код авторизации — не описание
      .replace(/(^|\s)(успешно|исполнено|выполнено)(?=\s|$)/gi, ' ')
      // Прочерк в пустой колонке (нет карты)
      .replace(/(^|\s)[—–-](?=\s|$)/g, ' ')
      .replace(/(^|\s)\d{6}(?=\s|$)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    last = { date: toIso(date), amount: Math.round(rub * 100) * sign, description, cardTail: card };
    continued = 0;
    lines.push(last);
  }
  const contract =
    input.map((r) => r.match(/номер\s+договора:?\s*(\d{6,})/i)?.[1]).find(Boolean) ?? null;
  return { format: 'pdf', lines, skipped, contract };
}

const hasAmount = (t: string) => [...t.matchAll(AMOUNT)].length > 0;
const startsWithDate = (t: string) => new RegExp(`^\\s*${DATE.source}`).test(t);

/**
 * В таблицах банков ячейки строки бывают на разной высоте: дата чуть выше,
 * сумма ниже, время ещё ниже. Строку «дата без суммы» склеиваем со следующими
 * (до двух), пока не встретится сумма или новая дата.
 */
export function mergeSplitRows(rows: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    let row = rows[i]!;
    if (startsWithDate(row) && !hasAmount(row)) {
      for (let k = 1; k <= 2 && i + 1 < rows.length; k++) {
        const next = rows[i + 1]!;
        if (startsWithDate(next)) break;
        row = `${row}  ${next}`;
        i++;
        if (hasAmount(next)) {
          // Время под датой — тоже часть строки
          const after = rows[i + 1];
          if (after && /^\s*\d{2}:\d{2}(:\d{2})?\s*$/.test(after)) {
            row = `${row}  ${after}`;
            i++;
          }
          break;
        }
      }
    }
    out.push(row);
  }
  return out;
}
