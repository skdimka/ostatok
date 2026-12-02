import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AccountDto, CatalogResponse, ReportResponse } from '@ostatok/shared';
import { monthBuckets } from '../src/budgets/reports.service';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;
const rub = (r: number) => r * 100;

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb(prisma);
});

describe('monthBuckets', () => {
  it('месяцы обрезаются по диапазону', () => {
    expect(monthBuckets('2026-10-15', '2026-12-10')).toEqual([
      { key: '2026-10', start: '2026-10-15', end: '2026-10-31' },
      { key: '2026-11', start: '2026-11-01', end: '2026-11-30' },
      { key: '2026-12', start: '2026-12-01', end: '2026-12-10' },
    ]);
  });
});

describe('отчёты', () => {
  it('по месяцам и периодам: доходы, расходы, статьи, деньги на конец', async () => {
    const reg = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ email: 'a@example.com', password: 'secret-password' });
    const at = (reg.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('ostatok_at='))!
      .split(';')[0]!;
    const base = `/api/budgets/${reg.body.budgets[0].id as string}`;
    const r = (m: 'get' | 'post' | 'put', p: string, b?: object) =>
      request(app.getHttpServer())
        [m](base + p)
        .set('Cookie', at)
        .send(b);
    await r('post', '/onboarding', {
      schedule: { kind: 'semiMonthly', day1: 10, day2: 25, shift: 'before' },
      balance: rub(10_000),
    }).expect(201);
    const catalog = (await r('get', '/catalog')).body as CatalogResponse;
    const food = catalog.categories.find((c) => c.name === 'Еда')!;
    const salary = catalog.incomeTypes.find((t) => t.name === 'Зарплата')!;
    const tx = (date: string, amount: number, extra: object) =>
      r('put', `/transactions/${randomUUID()}`, { date, amount, ...extra }).expect(201);
    await tx('2026-10-12', -rub(1_000), { categoryId: food.id, articleId: food.articles[0]!.id });
    await tx('2026-11-12', -rub(2_000), { categoryId: food.id });
    await tx('2026-11-30', -rub(500), { categoryId: food.id, articleId: food.articles[1]!.id });
    await tx('2026-11-30', rub(45_000), { incomeTypeId: salary.id });
    await r('put', '/periods/2026-11-25/plan', {
      expenses: [{ categoryId: food.id, amount: rub(12_000) }],
      incomes: [],
    }).expect(200);
    const savings = (await r('post', '/accounts', { name: 'Подушка', type: 'savings', balance: 0 }))
      .body as AccountDto;
    const card = ((await r('get', '/accounts')).body as AccountDto[]).find(
      (a) => a.name === 'Карта',
    )!;
    await r('put', `/transfers/${randomUUID()}`, {
      fromAccountId: card.id,
      toAccountId: savings.id,
      amount: rub(5_000),
      date: '2026-11-30',
    }).expect(201);

    const m = (await r('get', '/reports?from=2026-10-01&to=2026-11-30').expect(200))
      .body as ReportResponse;
    expect(m.buckets.map((b) => [b.key, b.income, b.expense, b.money])).toEqual([
      // История назад от старта 30.11: 10 000 − то, что прошло в ноябре до старта (−2 000)
      ['2026-10', 0, rub(1_000), rub(12_000)],
      // 10 000 − 500 (после старта) + 45 000 − 5 000 в подушку
      ['2026-11', rub(45_000), rub(2_500), rub(49_500)],
    ]);
    expect(m.totals).toEqual({ income: rub(45_000), expense: rub(3_500), saved: rub(5_000) });
    const foodRow = m.categories.find((c) => c.id === food.id)!;
    expect(foodRow).toMatchObject({
      total: rub(3_500),
      plan: rub(12_000),
      byBucket: [rub(1_000), rub(2_500)],
    });
    expect(foodRow.articles.map((a) => [a.name, a.total])).toEqual([
      ['без статьи', rub(2_000)],
      [food.articles[0]!.name, rub(1_000)],
      [food.articles[1]!.name, rub(500)],
    ]);

    const p = (await r('get', '/reports?from=2026-11-01&to=2026-11-30&group=period').expect(200))
      .body as ReportResponse;
    expect(p.buckets.map((b) => [b.key, b.start, b.end, b.expense])).toEqual([
      ['2026-10-25', '2026-11-01', '2026-11-09', 0],
      ['2026-11-10', '2026-11-10', '2026-11-24', rub(2_000)],
      ['2026-11-25', '2026-11-25', '2026-11-30', rub(500)],
    ]);

    // Будущий месяц: деньги не рисуем
    const future = (await r('get', '/reports?from=2026-11-01&to=2026-12-31').expect(200))
      .body as ReportResponse;
    expect(future.buckets.map((b) => b.money)).toEqual([rub(49_500), null]);

    await r('get', '/reports?from=2026-12-01&to=2026-11-01').expect(400);
  });
});
