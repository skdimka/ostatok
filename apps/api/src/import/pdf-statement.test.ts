import { describe, expect, it } from 'vitest';
import { parsePdfRows, pdfRows } from './pdf-statement';

/** Минимальный PDF: строки текста Helvetica сверху вниз (только ASCII). */
export function makePdf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const content = lines
    .map((l, i) => `BT /F1 10 Tf 40 ${780 - i * 16} Td (${esc(l)}) Tj ET`)
    .join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

describe('parsePdfRows', () => {
  it('Т-Банк: дата и время, знак, ₽, карта; продолжение описания; отклонённые', () => {
    const r = parsePdfRows([
      'Дата и время операции  Дата списания  Сумма операции  Описание  Карта',
      '30.11.2026 14:05  30.11.2026  -280.00 ₽  -280.00 ₽  Ярче  *4242',
      '29.11.2026 10:00  29.11.2026  -1 290.00 ₽  -1 290.00 ₽  OZON  *4242',
      'Москва RU',
      '28.11.2026 09:00  28.11.2026  +45 000.00 ₽  +45 000.00 ₽  Зарплата',
      '27.11.2026 12:00  27.11.2026  -500.00 ₽  Отклонена  Самокат',
      'Итого расходов  1 570.00 ₽',
    ]);
    expect(r.format).toBe('pdf');
    expect(r.skipped).toBe(1);
    expect(r.lines).toEqual([
      { date: '2026-11-30', amount: -28_000, description: 'Ярче', cardTail: '4242' },
      { date: '2026-11-29', amount: -129_000, description: 'OZON Москва RU', cardTail: '4242' },
      { date: '2026-11-28', amount: 4_500_000, description: 'Зарплата', cardTail: null },
    ]);
  });

  it('Сбер: расход без знака, поступление с «+», запятая в копейках', () => {
    const r = parsePdfRows([
      '30.11.2026  Супермаркеты  ПЯТЕРОЧКА  894,89  12 345,67',
      '29.11.2026  Перевод на карту  +3 249,00  13 240,56',
    ]);
    expect(r.lines.map((l) => [l.date, l.amount])).toEqual([
      ['2026-11-30', -89_489],
      ['2026-11-29', 324_900],
    ]);
    expect(r.lines[0]!.description).toBe('Супермаркеты ПЯТЕРОЧКА');
  });
});

describe('ячейки на разной высоте (Т-Банк)', () => {
  it('дата, сумма и время на соседних строках — одна операция', () => {
    const r = parsePdfRows([
      'Дата и время  Сумма  Описание',
      '30.11.2026',
      '-280.00 ₽  -280.00 ₽  Ярче  *4242',
      '14:05',
      '29.11.2026  -1 290.00 ₽  OZON',
    ]);
    expect(r.lines).toEqual([
      { date: '2026-11-30', amount: -28_000, description: 'Ярче', cardTail: '4242' },
      { date: '2026-11-29', amount: -129_000, description: 'OZON', cardTail: null },
    ]);
  });
});

describe('справка о движении средств Т-Банка', () => {
  it('время под датой, карта последней колонкой, прочерк без карты, номер страницы', () => {
    const r = parsePdfRows([
      'Дата и время  Дата  Сумма в валюте  Сумма операции  Описание  Номер',
      '30.11.2026  30.11.2026  -149.04  ₽  -149.04  ₽  Оплата в YARCHE Tomsk  1111',
      '17:53  18:08  RUS',
      '29.11.2026  29.11.2026  -250.00  ₽  -250.00  ₽  Внешний перевод по  1111',
      '11:09  11:10  номеру телефона',
      '+79528950525',
      '7',
      '19.11.2026  19.11.2026  +1 294.00  ₽  +1 294.00  ₽  Пополнение через СБП.  —',
      '10:00  10:01  Яндекс.Такси',
      '01.11.2026  01.11.2026  -278.00  ₽  -278.00  ₽  Оплата в YANDEX*4121*GO  1111',
      'Пополнения:  1 294,00  ₽',
    ]);
    expect(r.lines).toEqual([
      {
        date: '2026-11-30',
        amount: -14_904,
        description: 'Оплата в YARCHE Tomsk RUS',
        cardTail: '1111',
      },
      {
        date: '2026-11-29',
        amount: -25_000,
        description: 'Внешний перевод по номеру телефона +79528950525',
        cardTail: '1111',
      },
      {
        date: '2026-11-19',
        amount: 129_400,
        description: 'Пополнение через СБП. Яндекс.Такси',
        cardTail: null,
      },
      {
        date: '2026-11-01',
        amount: -27_800,
        description: 'Оплата в YANDEX*4121*GO',
        cardTail: '1111',
      },
    ]);
  });
});

describe('pdfRows', () => {
  it('достаёт строки из настоящего PDF', async () => {
    const rows = await pdfRows(makePdf(['Statement', '30.11.2026 14:05 -280.00 RUB Yarche']));
    expect(rows).toEqual(['Statement', '30.11.2026 14:05 -280.00 RUB Yarche']);
    expect(parsePdfRows(rows).lines).toEqual([
      { date: '2026-11-30', amount: -28_000, description: 'Yarche', cardTail: null },
    ]);
  });
});
