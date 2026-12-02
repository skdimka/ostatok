import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AccountDto, AnalyticsResponse, CatalogResponse } from '@ostatok/shared';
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

describe('аналитика', () => {
  it('периоды, подсказка про еду, доли месяца и норма сбережений', async () => {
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

    // Три прошлых периода: план еды 12 000, факт 14 000–16 000
    for (const [key, date, fact] of [
      ['2026-10-10', '2026-10-12', 14_000],
      ['2026-10-25', '2026-10-26', 15_000],
      ['2026-11-10', '2026-11-12', 16_000],
    ] as const) {
      await r('put', `/periods/${key}/plan`, {
        expenses: [{ categoryId: food.id, amount: rub(12_000) }],
        incomes: [],
      }).expect(200);
      await r('put', `/transactions/${randomUUID()}`, {
        date,
        amount: -rub(fact),
        categoryId: food.id,
      }).expect(201);
    }
    await r('put', `/transactions/${randomUUID()}`, {
      date: '2026-11-25',
      amount: rub(45_000),
      incomeTypeId: salary.id,
    }).expect(201);
    const savings = (await r('post', '/accounts', { name: 'Подушка', type: 'savings', balance: 0 }))
      .body as AccountDto;
    const card = ((await r('get', '/accounts')).body as AccountDto[]).find(
      (a) => a.name === 'Карта',
    )!;
    await r('put', `/transfers/${randomUUID()}`, {
      fromAccountId: card.id,
      toAccountId: savings.id,
      amount: rub(4_500),
      date: '2026-11-30',
    }).expect(201);

    const a = (await r('get', '/analytics?periods=4&month=2026-11').expect(200))
      .body as AnalyticsResponse;
    expect(a.periods.map((p) => [p.key, p.expense, p.current])).toEqual([
      ['2026-10-10', rub(14_000), false],
      ['2026-10-25', rub(15_000), false],
      ['2026-11-10', rub(16_000), false],
      ['2026-11-25', 0, true],
    ]);
    expect(a.insight).toEqual({
      categoryId: food.id,
      name: 'Еда',
      plan: rub(12_000),
      avgFact: rub(15_000),
      suggested: rub(15_000),
      periods: 3,
    });
    expect(a.month).toMatchObject({ month: '2026-11', income: rub(45_000), expense: rub(16_000) });
    expect(a.habits.savingsRate).toBeCloseTo(0.1);
    expect(a.habits.planAccuracy).toBe(0); // в прошлом периоде еда вышла за план
  });
});
