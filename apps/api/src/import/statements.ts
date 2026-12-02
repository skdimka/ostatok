/**
 * Разбор выписок банков в строки операций. Формат определяется по заголовку:
 * - Т-Банк (CSV из приложения): «Дата операции;…;Номер карты;Статус;Сумма операции;…;Описание»;
 * - любой CSV, где есть колонки с датой, суммой и описанием (ищем по словам в заголовке).
 * PDF не разбираем: у каждого банка своя вёрстка.
 */

export interface StatementLine {
  date: string;
  /** Копейки: расход < 0, поступление > 0. */
  amount: number;
  description: string;
  /** Последние 4 цифры карты, если банк их пишет. */
  cardTail: string | null;
}

export interface ParsedStatement {
  format: 'tbank' | 'generic' | 'pdf';
  lines: StatementLine[];
  skipped: number;
  /** Номер договора из шапки выписки — чей это счёт. */
  contract?: string | null;
}

/** «…на договор 4000000001» / «с договора …» → номер договора другого счёта. */
export function counterContract(description: string): string | null {
  return description.match(/договор[а-я]*\s*№?\s*(\d{6,})/i)?.[1] ?? null;
}

/**
 * Ключ группы «один получатель»: договор, иначе описание без чисел
 * (номера магазинов, суммы), но телефон оставляем — это разные люди.
 */
export function groupKey(description: string): string {
  const contract = counterContract(description);
  if (contract) return `договор ${contract}`;
  const text = description
    .toLowerCase()
    .replace(/(\+7\d{10})|\d+/g, (_m, phone: string | undefined) => phone ?? ' ')
    .replace(/[*#№"«»().,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // «Оплата в YARCHE Tomsk RUS» и «Оплата в YARCHE Zonalnaya Sta RUS» — один магазин:
  // берём бренд (первое осмысленное слово), а для агрегаторов — ещё и сервис
  // «AIA SAMOKAT Moscow» — эквайринг без «Оплата в»: тоже покупка
  const first = text.split(' ')[0]!;
  const pay =
    text.match(/^(?:оплата\s+в|покупка\s+в|покупка)\s+(.+)$/) ??
    (PREFIXES.has(first) ? (['', text] as unknown as RegExpMatchArray) : null);
  if (pay) {
    const words = pay[1]!.split(' ').filter((w) => w.length >= 2 && !PREFIXES.has(w));
    const brand = words[0];
    if (brand) {
      const service = AGGREGATORS.has(brand) && words[1] ? ` ${words[1]}` : '';
      return `оплата в ${brand}${service}`;
    }
  }
  // «Пополнение. Bank VTB (PAO) g. Tomsk RUS» — без города: первые три слова
  if (text.startsWith('пополнение')) return text.split(' ').slice(0, 3).join(' ');
  return text.slice(0, 60);
}

/** Префиксы эквайринга и формы собственности — не бренд. */
const PREFIXES = new Set(['sber', 'ym', 'aia', 'ip', 'ип', 'ооо', 'ао', 'пао', 'oao', 'ooo', 'g']);
/** Агрегаторы: Яндекс Go и Яндекс Еда — разные траты. */
const AGGREGATORS = new Set(['yandex', 'яндекс', 'ozon', 'wb', 'wildberries', 'сервисы']);

/** Т-Банк отдаёт CSV в windows-1251; остальные — обычно UTF-8. */
export function decodeCsv(buf: Buffer): string {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  const text = utf8.includes('�') ? new TextDecoder('windows-1251').decode(buf) : utf8;
  return text.replace(/^﻿/, '');
}

/** CSV с разделителем «;» или «,» и кавычками. */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep =
    (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

/** «-1 445,50» / «1445.50» / «−280» → копейки. */
function amount(s: string | undefined): number | null {
  const v = (s ?? '')
    .replace(/[\s ₽]/g, '')
    .replace('−', '-')
    .replace(',', '.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(v)) return null;
  return Math.round(Number(v) * 100);
}

/** «30.11.2026 14:05:00» / «30.11.2026» / «2026-11-30» → 'YYYY-MM-DD'. */
function date(s: string | undefined): string | null {
  const v = (s ?? '').trim();
  let m = v.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

const find = (header: string[], ...words: RegExp[]) =>
  header.findIndex((h) => words.some((w) => w.test(h.trim().toLowerCase())));

export function parseStatement(text: string): ParsedStatement {
  const rows = parseCsv(text);
  const header = rows[0] ?? [];
  const body = rows.slice(1);
  const lines: StatementLine[] = [];
  let skipped = 0;

  const isTbank =
    find(header, /^дата операции$/) >= 0 &&
    find(header, /^сумма операции$/) >= 0 &&
    find(header, /^описание$/) >= 0;

  if (isTbank) {
    const iDate = find(header, /^дата операции$/);
    const iCard = find(header, /^номер карты$/);
    const iStatus = find(header, /^статус$/);
    const iAmount = find(header, /^сумма операции$/);
    const iDesc = find(header, /^описание$/);
    for (const r of body) {
      const d = date(r[iDate]);
      const a = amount(r[iAmount]);
      // Отклонённые и не прошедшие операции денег не двигают
      if (!d || !a || (iStatus >= 0 && r[iStatus]?.trim().toUpperCase() !== 'OK')) {
        skipped++;
        continue;
      }
      const card = iCard >= 0 ? (r[iCard]?.match(/(\d{4})\s*$/)?.[1] ?? null) : null;
      lines.push({ date: d, amount: a, description: (r[iDesc] ?? '').trim(), cardTail: card });
    }
    return { format: 'tbank', lines, skipped };
  }

  const iDate = find(header, /дата/);
  const iAmount = find(header, /сумма|amount/);
  const iDesc = find(header, /описание|назначение|комментарий|контрагент|получатель|description/);
  if (iDate < 0 || iAmount < 0) {
    throw new Error('Не нашёл колонки с датой и суммой. Нужен CSV с заголовком');
  }
  for (const r of body) {
    const d = date(r[iDate]);
    const a = amount(r[iAmount]);
    if (!d || !a) {
      skipped++;
      continue;
    }
    lines.push({
      date: d,
      amount: a,
      description: iDesc >= 0 ? (r[iDesc] ?? '').trim() : '',
      cardTail: null,
    });
  }
  return { format: 'generic', lines, skipped };
}

/**
 * Слово для правила. Для оплат — бренд («yarche», «samokat»): так правило
 * сработает и в другом городе, и с префиксом эквайринга. Иначе — начало описания.
 */
export function rulePattern(description: string): string | null {
  const key = groupKey(description);
  if (key.startsWith('оплата в ')) {
    const words = key.slice('оплата в '.length).split(' ');
    const word = words.at(-1)!;
    return word.length >= 4 ? word : null;
  }
  const p = description
    .toLowerCase()
    .split(/\d/)[0]!
    .replace(/[*#№]+$/, '')
    .trim()
    .slice(0, 60);
  return p.length >= 4 ? p : null;
}
