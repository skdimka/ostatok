import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AccountDto, CatalogResponse, GoalDto } from '@ostatok/shared';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;
const rub = (r: number) => r * 100;

async function setup(email = 'a@example.com') {
  const reg = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email, password: 'secret-password' });
  const at = (reg.headers['set-cookie'] as unknown as string[])
    .find((c) => c.startsWith('ostatok_at='))!
    .split(';')[0]!;
  const budgetId = reg.body.budgets[0].id as string;
  const base = `/api/budgets/${budgetId}`;
  const http = {
    get: (p: string) =>
      request(app.getHttpServer())
        .get(base + p)
        .set('Cookie', at),
    put: (p: string, b: object) =>
      request(app.getHttpServer())
        .put(base + p)
        .set('Cookie', at)
        .send(b),
    post: (p: string, b: object = {}) =>
      request(app.getHttpServer())
        .post(base + p)
        .set('Cookie', at)
        .send(b),
    del: (p: string) =>
      request(app.getHttpServer())
        .delete(base + p)
        .set('Cookie', at),
  };
  await http
    .post('/onboarding', {
      schedule: { kind: 'semiMonthly', day1: 10, day2: 25, shift: 'before' },
      balance: rub(10_000),
    })
    .expect(201);
  const catalog = (await http.get('/catalog')).body as CatalogResponse;
  const cat = (n: string) => catalog.categories.find((c) => c.name === n)!;
  const spend = (categoryId: string, amount: number, articleId?: string) =>
    http
      .put(`/transactions/${randomUUID()}`, {
        date: '2026-11-30',
        amount: -rub(amount),
        categoryId,
        articleId,
      })
      .expect(201);
  return { http, cat, spend };
}

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb(prisma);
});

describe('цели', () => {
  it('подушка на накопительном счёте: накоплено = баланс, «за период» — до срока', async () => {
    const { http } = await setup();
    const savings = (
      await http.post('/accounts', { name: 'Подушка', type: 'savings', balance: rub(2_222) })
    ).body as AccountDto;
    const goal = (
      await http
        .post('/goals', {
          kind: 'goal',
          name: 'Подушка безопасности',
          icon: '🛟',
          target: rub(210_000),
          deadline: '2027-11-25',
          accountId: savings.id,
        })
        .expect(201)
    ).body as GoalDto;
    // С 25.11.2026 по 25.11.2027 — 25 периодов (2 ЗП в месяц)
    expect(goal).toMatchObject({ saved: rub(2_222), left: rub(207_778), periodsLeft: 25 });
    expect(goal.perPeriod).toBe(rub(8_312)); // 207 778 / 25 → вверх до сотни рублей
  });

  it('копилка: отложено — взносы в статью, потрачено — из другой строки', async () => {
    const { http, cat, spend } = await setup();
    const save = cat('Накопления');
    const car = cat('Транспорт');
    const service = car.articles.find((a) => a.name === 'Обслуживание')!;
    await spend(save.id, 1_000);
    await spend(car.id, 600, service.id);
    await spend(car.id, 900); // бензин без статьи — не из копилки
    const res = await http
      .post('/goals', {
        kind: 'jar',
        name: 'Обслуживание авто',
        categoryId: save.id,
        spendCategoryId: car.id,
        spendArticleId: service.id,
      })
      .expect(201);
    expect(res.body).toMatchObject({ saved: rub(1_000), spent: rub(600) });
  });

  it('долг: выплаты считаются только после создания; план периода виден', async () => {
    const { http, cat, spend } = await setup();
    const credit = cat('Кредиты и рассрочки');
    await http.put('/periods/current/plan', {
      expenses: [{ categoryId: credit.id, amount: rub(9_700) }],
      incomes: [],
    });
    const created = (
      await http
        .post('/goals', {
          kind: 'debt',
          name: 'Рассрочка',
          target: rub(29_100),
          categoryId: credit.id,
        })
        .expect(201)
    ).body as GoalDto;
    expect(created).toMatchObject({ saved: 0, left: rub(29_100) });
    await spend(credit.id, 9_700);
    const [goal] = (await http.get('/goals').expect(200)).body as GoalDto[];
    expect(goal).toMatchObject({
      saved: rub(9_700),
      left: rub(19_400),
      thisPeriod: { plan: rub(9_700), fact: rub(9_700) },
    });
  });

  it('валидация, чужие категории, архив', async () => {
    const a = await setup('a@example.com');
    const b = await setup('b@example.com');
    await a.http.post('/goals', { kind: 'goal', name: 'Без привязки' }).expect(400);
    await a.http
      .post('/goals', { kind: 'debt', name: 'Долг', categoryId: a.cat('Прочее').id })
      .expect(400); // без суммы
    await b.http
      .post('/goals', { kind: 'goal', name: 'Чужая', categoryId: a.cat('Прочее').id })
      .expect(400);
    const g = (
      await a.http.post('/goals', { kind: 'goal', name: 'Отпуск', categoryId: a.cat('Досуг').id })
    ).body as GoalDto;
    await b.http.del(`/goals/${g.id}`).expect(404);
    await a.http.del(`/goals/${g.id}`).expect(204);
    expect((await a.http.get('/goals')).body).toEqual([]);
  });
});
