import type { INestApplication } from '@nestjs/common';
import { importDocSchema } from '@ostatok/shared';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sampleSheets } from '../src/import/budget-sheet.test';
import { ImportService } from '../src/import/import.service';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;
let imports: ImportService;

async function sampleXlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of sampleSheets()) {
    const ws = wb.addWorksheet(name);
    for (const row of rows) ws.addRow(row.length ? row : [null]);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function setup(email = 'a@example.com') {
  const reg = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email, password: 'secret-password' });
  const at = (reg.headers['set-cookie'] as unknown as string[])
    .find((c) => c.startsWith('ostatok_at='))!
    .split(';')[0]!;
  const budgetId = reg.body.budgets[0].id as string;
  const userId = reg.body.user.id as string;
  await request(app.getHttpServer())
    .post(`/api/budgets/${budgetId}/onboarding`)
    .set('Cookie', at)
    .send({
      schedule: { kind: 'semiMonthly', day1: 10, day2: 25, shift: 'before' },
      balance: 1_250_100,
    })
    .expect(201);
  return { at, budgetId, userId };
}

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
  imports = app.get(ImportService);
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb(prisma);
});

describe('импорт таблицы (серверная команда)', () => {
  it('превью ничего не меняет, применение заменяет категории, планы и операции', async () => {
    const { at, budgetId, userId } = await setup();
    const preview = await imports.preview(await sampleXlsx());
    expect(preview.stats).toMatchObject({ expenses: 5, incomes: 2, plans: 3 });
    expect(await prisma.transaction.count()).toBe(0);

    const doc = importDocSchema.parse(preview.doc);
    expect(await imports.apply(budgetId, userId, doc)).toEqual({
      transactions: 7,
      plans: 3,
      categories: 4,
    });

    // Период 23/10: ключ — номинальная дата 25.10 (воскресенье → пятница 23.10)
    const s = await request(app.getHttpServer())
      .get(`/api/budgets/${budgetId}/periods/2026-10-25/summary`)
      .set('Cookie', at)
      .expect(200);
    expect(s.body.period).toMatchObject({ start: '2026-10-23', end: '2026-11-09' });
    expect(s.body.totals.plannedExpenses).toBe(2_200_000);
    expect(s.body.incomes).toContainEqual(
      expect.objectContaining({ name: 'Зарплата', guaranteed: true, plan: 4_000_000 }),
    );

    // История до стартовой даты (30.11) баланс не меняет, операции после — уменьшают
    const cur = await request(app.getHttpServer())
      .get(`/api/budgets/${budgetId}/periods/current/summary`)
      .set('Cookie', at);
    expect(cur.body.totals.money).toBe(1_250_100 - 52_764 - 57_000);

    // Прошедшие периоды из таблицы закрыты — главная не просит их закрыть
    expect(await prisma.periodClose.count({ where: { budgetId } })).toBe(3);
    expect(cur.body.previousNeedsClose).toBe(false);

    // Повторный импорт не удваивает данные
    await imports.apply(budgetId, userId, doc);
    expect(await prisma.transaction.count()).toBe(7);
    expect(await prisma.category.count({ where: { budgetId } })).toBe(4);
  });

  it('не xlsx — понятная ошибка', async () => {
    await expect(imports.preview(Buffer.from('not a spreadsheet'))).rejects.toThrow('Нужен .xlsx');
  });

  it('ссылка на несуществующую категорию — ошибка, данные не тронуты', async () => {
    const { budgetId, userId } = await setup();
    const before = await prisma.category.count({ where: { budgetId } });
    const doc = importDocSchema.parse({
      categories: [{ name: 'Еда', articles: [] }],
      incomeTypes: [{ name: 'Зарплата', guaranteed: true }],
      plans: [],
      transactions: [{ date: '2026-11-01', amount: -100, category: 'Нет такой' }],
    });
    await expect(imports.apply(budgetId, userId, doc)).rejects.toThrow();
    expect(await prisma.category.count({ where: { budgetId } })).toBe(before);
  });
});
