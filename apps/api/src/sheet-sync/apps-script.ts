/**
 * Код Apps Script для таблицы пользователя: принимает изменения операций от «Остатка».
 * Лист «Расходы»: Дата | Категория | Статья | Название | Стоимость.
 * Лист «Доходы»: Дата | Тип | Комментарий | Сумма.
 * В скрытой колонке H — id операции, по нему строку находим для правки и удаления.
 */
export function appsScript(secret: string): string {
  return `// «Остаток» → эта таблица. Вставьте целиком в Расширения → Apps Script.
const SECRET = '${secret}';
const ID_COL = 8; // H — id операции из «Остатка» (колонка скрыта)
const SHEETS = { exp: 'Расходы', inc: 'Доходы' };
let TZ = 'Etc/UTC';

function doPost(e) {
  const body = JSON.parse(e.postData.contents);
  // Ошибка — исключением: Google отдаёт её страницей прямо с script.google.com,
  // а обычный ответ — перенаправлением на googleusercontent (он бывает недоступен).
  if (body.secret !== SECRET) throw new Error('OSTATOK: bad secret');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    TZ = ss.getSpreadsheetTimeZone();
    const results = (body.ops || []).map(function (op) { return apply(ss, op); });
    return out({ ok: true, results: results });
  } finally {
    lock.releaseLock();
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function iso(v) {
  const isDate = Object.prototype.toString.call(v) === '[object Date]';
  return isDate ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : '';
}

// Дата как в самой таблице — номер дня с 30.12.1899: без сдвигов часовых поясов
function asDate(s) {
  const p = s.split('-').map(Number);
  return (Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(1899, 11, 30)) / 86400000;
}

function money(v) {
  if (typeof v === 'number') return v;
  return Number(String(v).replace(/[\\s ₽]/g, '').replace(',', '.')) || 0;
}

// Старая строка без id (перенесена из таблицы): ищем по дате, категории и сумме
function sameRow(kind, r, o) {
  if (iso(r[0]) !== o.date) return false;
  if (String(r[1]).trim().toLowerCase() !== String(o.category).trim().toLowerCase()) return false;
  if (kind === 'exp') {
    const a = String(r[2]).trim().toLowerCase();
    if (o.article && a !== String(o.article).trim().toLowerCase()) return false;
    return Math.abs(money(r[4]) - o.amount) < 0.005;
  }
  return Math.abs(money(r[3]) - o.amount) < 0.005;
}

function find(ss, kind, op) {
  const sh = ss.getSheetByName(SHEETS[kind]);
  if (!sh) return null;
  const last = sh.getLastRow();
  if (last < 2) return null;
  const ids = sh.getRange(2, ID_COL, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === op.id) return { sh: sh, row: i + 2 };
  if (op.old && op.old.kind === kind) {
    const vals = sh.getRange(2, 1, last - 1, 5).getValues();
    for (let i = vals.length - 1; i >= 0; i--) {
      if (!ids[i][0] && sameRow(kind, vals[i], op.old)) return { sh: sh, row: i + 2 };
    }
  }
  return null;
}

function apply(ss, op) {
  let hit = null;
  ['exp', 'inc'].forEach(function (k) {
    const f = find(ss, k, op);
    if (!f) return;
    if (op.delete || k !== op.kind) f.sh.deleteRow(f.row);
    else hit = f;
  });
  if (op.delete) return 'deleted';
  const sh = hit ? hit.sh : ss.getSheetByName(SHEETS[op.kind]);
  if (!sh) return 'no sheet ' + SHEETS[op.kind];
  const row = hit ? hit.row : lastDataRow(sh) + 1;
  // Сначала дата и категория: выпадающий список статей считается формулой
  // по категории — пусть таблица его пересчитает до записи статьи.
  sh.getRange(row, 1).setNumberFormat('d mmmm');
  sh.getRange(row, 1, 1, 2).setValues([[asDate(op.date), op.category]]);
  sh.getRange(row, ID_COL).setValue(op.id);
  SpreadsheetApp.flush();
  const rest = op.kind === 'exp'
    ? [op.article || '', op.comment || '', op.amount]
    : [op.comment || '', op.amount];
  const range = sh.getRange(row, 3, 1, rest.length);
  try {
    range.setValues([rest]);
  } catch (err) {
    // Статьи нет в списке таблицы — пишем без проверки, чтобы трата не потерялась
    sh.getRange(row, 3).setDataValidation(null);
    range.setValues([rest]);
  }
  if (!sh.isColumnHiddenByUser(ID_COL)) sh.hideColumns(ID_COL);
  return hit ? 'updated' : 'added';
}

// Последняя строка с датой в колонке A (справа на листах бывают справочники)
function lastDataRow(sh) {
  const a = sh.getRange(1, 1, sh.getMaxRows(), 1).getValues();
  for (let i = a.length - 1; i >= 0; i--) if (a[i][0] !== '' && a[i][0] !== null) return i + 1;
  return 1;
}
`;
}
