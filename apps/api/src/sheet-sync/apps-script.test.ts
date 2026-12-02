import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { appsScript } from './apps-script';

/** Мини-модель листа Google Таблиц: только то, что использует скрипт. */
class Sheet {
  hidden = false;
  /** Строгая проверка статьи (колонка C), как выпадающий список в таблице. */
  strictC: string[] | null = null;
  formats: Record<string, string> = {};
  constructor(public rows: unknown[][]) {}
  private cell(r: number, c: number) {
    return this.rows[r - 1]?.[c - 1] ?? '';
  }
  private put(r: number, c: number, x: unknown) {
    while (this.rows.length < r) this.rows.push([]);
    const row = this.rows[r - 1]!;
    while (row.length < c - 1) row.push('');
    row[c - 1] = x;
  }
  getLastRow() {
    for (let i = this.rows.length; i > 0; i--)
      if (this.rows[i - 1]!.some((v) => v !== '' && v != null)) return i;
    return 0;
  }
  getMaxRows() {
    return Math.max(this.rows.length, 50);
  }
  getRange(r: number, c: number, nr = 1, nc = 1) {
    return {
      getValues: () =>
        Array.from({ length: nr }, (_, i) =>
          Array.from({ length: nc }, (_, j) => this.cell(r + i, c + j)),
        ),
      setValues: (v: unknown[][]) => {
        if (this.strictC && c <= 3 && c + nc > 3 && !this.strictC.includes(String(v[0]![3 - c])))
          throw new Error('Данные не соответствуют правилам проверки');
        v.forEach((row, i) => row.forEach((x, j) => this.put(r + i, c + j, x)));
      },
      setValue: (x: unknown) => this.put(r, c, x),
      setNumberFormat: (f: string) => (this.formats[`${r}:${c}`] = f),
      setDataValidation: () => (this.strictC = null),
    };
  }
  deleteRow(r: number) {
    this.rows.splice(r - 1, 1);
  }
  isColumnHiddenByUser() {
    return this.hidden;
  }
  hideColumns() {
    this.hidden = true;
  }
}

const d = (s: string) => {
  const [y, m, dd] = s.split('-').map(Number);
  return new Date(y!, m! - 1, dd);
};

/** Дата в таблице — номер дня: 01.12.2026 → 46357. */
const serial = (s: string) => (Date.parse(s) - Date.UTC(1899, 11, 30)) / 86_400_000;

function run(sheets: Record<string, Sheet>, ops: object[], secret = 's3cret') {
  const ctx: Record<string, unknown> = {
    SpreadsheetApp: {
      flush: () => {},
      getActiveSpreadsheet: () => ({
        getSheetByName: (n: string) => sheets[n],
        getSpreadsheetTimeZone: () => 'Asia/Tomsk',
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (t: string) => ({ setMimeType: () => JSON.parse(t) }),
    },
    Session: { getScriptTimeZone: () => 'UTC' },
    Utilities: {
      formatDate: (v: Date) =>
        `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`,
    },
  };
  runInNewContext(appsScript('s3cret'), ctx);
  return (ctx['doPost'] as (e: object) => { ok: boolean; results: string[] })({
    postData: { contents: JSON.stringify({ secret, ops }) },
  });
}

function sheets() {
  return {
    Расходы: new Sheet([
      ['Дата', 'Категория', 'Статья', 'Название', 'Стоимость'],
      [d('2026-11-29'), 'Еда', 'Еда', 'ярче', 280],
      [d('2026-11-29'), 'Авто', 'Бензин', '', 1500],
    ]),
    Доходы: new Sheet([
      ['Дата', 'Тип', 'Комментарий', 'Сумма', '', 'Типы доходов'],
      [d('2026-11-29'), 'Подработка', 'яндекс про', '3 398', '', 'Зарплата'],
      ['', '', '', '', '', 'Премия'],
      ['', '', '', '', '', 'Подработка'],
    ]),
  };
}

describe('Apps Script таблицы', () => {
  it('чужой секрет — отказ', () => {
    expect(() => run(sheets(), [], 'nope')).toThrow('bad secret');
  });

  it('новая трата — строка после последней даты, id в скрытой H, формат даты', () => {
    const s = sheets();
    const r = run(s, [
      {
        id: 'a1',
        kind: 'exp',
        date: '2026-12-01',
        category: 'Еда',
        article: 'Кафе',
        comment: 'обед',
        amount: 441,
      },
      {
        id: 'b1',
        kind: 'inc',
        date: '2026-12-01',
        category: 'Зарплата',
        comment: '',
        amount: 45000,
      },
    ]);
    expect(r.results).toEqual(['added', 'added']);
    expect(s.Расходы.rows[3]!.slice(0, 5)).toEqual([
      serial('2026-12-01'),
      'Еда',
      'Кафе',
      'обед',
      441,
    ]);
    expect(s.Расходы.rows[3]![7]).toBe('a1');
    expect(s.Расходы.formats['4:1']).toBe('d mmmm');
    expect(s.Расходы.hidden).toBe(true);
    // Справочник типов в F не мешает: строка дохода — сразу после данных
    expect(s.Доходы.rows[2]!.slice(0, 4)).toEqual([serial('2026-12-01'), 'Зарплата', '', 45000]);
    expect(s.Доходы.rows[2]![5]).toBe('Премия');
  });

  it('правка и удаление по id; старая строка без id — по дате, категории и сумме', () => {
    const s = sheets();
    run(s, [
      {
        id: 'a1',
        kind: 'exp',
        date: '2026-12-01',
        category: 'Еда',
        article: '',
        comment: '',
        amount: 100,
      },
    ]);
    expect(
      run(s, [
        {
          id: 'a1',
          kind: 'exp',
          date: '2026-12-01',
          category: 'Еда',
          article: '',
          comment: 'x',
          amount: 150,
        },
      ]).results,
    ).toEqual(['updated']);
    expect(s.Расходы.rows[3]![4]).toBe(150);
    run(s, [{ id: 'a1', delete: true }]);
    expect(s.Расходы.rows).toHaveLength(3);

    // Доход из таблицы (сумма текстом «3 398»): удаление в приложении убирает строку
    run(s, [
      {
        id: 'old',
        delete: true,
        old: { kind: 'inc', date: '2026-11-29', category: 'Подработка', article: '', amount: 3398 },
      },
    ]);
    expect(s.Доходы.rows[1]![1]).toBe('');
    // Правка старой траты — строка обновляется на месте и получает id
    run(s, [
      {
        id: 'old2',
        kind: 'exp',
        date: '2026-11-29',
        category: 'Авто',
        article: 'Бензин',
        comment: '',
        amount: 2000,
        old: { kind: 'exp', date: '2026-11-29', category: 'Авто', article: 'Бензин', amount: 1500 },
      },
    ]);
    expect(s.Расходы.rows[2]!.slice(0, 5)).toEqual([
      serial('2026-11-29'),
      'Авто',
      'Бензин',
      '',
      2000,
    ]);
    expect(s.Расходы.rows[2]![7]).toBe('old2');
  });

  it('расход стал доходом — строка переезжает на другой лист', () => {
    const s = sheets();
    run(s, [
      {
        id: 'x',
        kind: 'exp',
        date: '2026-12-01',
        category: 'Еда',
        article: '',
        comment: '',
        amount: 10,
      },
    ]);
    run(s, [
      { id: 'x', kind: 'inc', date: '2026-12-01', category: 'Другое', comment: '', amount: 10 },
    ]);
    expect(s.Расходы.rows).toHaveLength(3);
    expect(s.Доходы.rows[2]![7]).toBe('x');
  });

  it('статьи нет в выпадающем списке — проверка снимается с ячейки, трата записана', () => {
    const s = sheets();
    s.Расходы.strictC = ['Еда', 'Кафе'];
    run(s, [
      {
        id: 'z',
        kind: 'exp',
        date: '2026-12-01',
        category: 'Накопления',
        article: 'Новая',
        comment: '',
        amount: 200,
      },
    ]);
    expect(s.Расходы.rows[3]!.slice(1, 5)).toEqual(['Накопления', 'Новая', '', 200]);
    expect(s.Расходы.rows[3]![7]).toBe('z');
  });
});
