import ExcelJS from 'exceljs';
import type { Cell, Sheets } from './budget-sheet';

/** Значение ячейки exceljs → простое: формулы — результат, rich text — текст. */
function plain(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || v instanceof Date) return v;
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'object') {
    if ('result' in v) return plain(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return String(v.text);
    if ('error' in v) return null;
  }
  return null;
}

export async function readXlsx(buffer: Buffer): Promise<Sheets> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheets: Sheets = new Map();
  wb.eachSheet((ws) => {
    const rows: Cell[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const cells: Cell[] = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        cells[col - 1] = plain(cell.value);
      });
      rows[n - 1] = Array.from(cells, (c) => c ?? null);
    });
    sheets.set(
      ws.name,
      Array.from(rows, (r) => r ?? []),
    );
  });
  return sheets;
}
