import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogResponse } from '@ostatok/shared';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;

const rub = (r: number) => r * 100;
const semi = { kind: 'semiMonthly', day1: 10, day2: 25, shift: 'before' };

/** Пользователь после онбординга: 2 ЗП 10 и 25, на карте balance. Сегодня 30.11.2026. */
async function setup(email = 'a@example.com', balance = rub(12_501)) {
  const reg = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email, password: 'secret-password' });
  const at = (reg.headers['set-cookie'] as unknown as string[])
    .find((c) => c.startsWith('ostatok_at='))!
    .split(';')[0]!;
  const budgetId = reg.body.budgets[0].id as string;
  const http = {
    get: (p: string) =>
      request(app.getHttpServer()).get(`/api/budgets/${budgetId}${p}`).set('Cookie', at),
    put: (p: string, b: object) =>
      request(app.getHttpServer()).put(`/api/budgets/${budgetId}${p}`).set('Cookie', at).send(b),
    post: (p: string, b: object = {}) =>
      request(app.getHttpServer()).post(`/api/budgets/${budgetId}${p}`).set('Cookie', at).send(b),
    del: (p: string) =>
      request(app.getHttpServer()).delete(`/api/budgets/${budgetId}${p}`).set('Cookie', at),
  };
  await http.post('/onboarding', { schedule: semi, balance }).expect(201);
  const catalog = (await http.get('/catalog').expect(200)).body as CatalogResponse;
  const cat = (name: string) => catalog.categories.find((c) => c.name === name)!;
  const inc = (name: string) => catalog.incomeTypes.find((t) => t.name === name)!;
  return { at, budgetId, http, catalog, cat, inc };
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

describe('сводка периода', () => {
  it('без плана и операций остаток = деньги на счетах', async () => {
    const { http } = await setup();
    const res = await http.get('/periods/current/summary').expect(200);
    expect(res.body.period).toMatchObject({
      key: '2026-11-25',
      start: '2026-11-25',
      end: '2026-12-09',
    });
    expect(res.body).toMatchObject({
      isCurrent: true,
      previousKey: '2026-11-10',
      nextKey: '2026-12-10',
    });
    expect(res.body.totals).toMatchObject({ money: rub(12_501), toPay: 0, remainder: rub(12_501) });
  });

  it('план, расходы и доходы: остаток считается по формуле', async () => {
    const { http, cat, inc } = await setup('a@example.com', rub(20_000));
    const food = cat('Еда');
    const home = cat('Жильё');
    await http
      .put('/periods/current/plan', {
        expenses: [
          { categoryId: home.id, amount: rub(11_930) },
          { categoryId: food.id, articleId: food.articles[0]!.id, amount: rub(8_000) },
          { categoryId: food.id, amount: rub(4_000) },
        ],
        incomes: [{ incomeTypeId: inc('Подработка').id, amount: rub(10_000) }],
      })
      .expect(200);

    const tx = (amount: number, extra: object, date = '2026-11-30') =>
      http.put(`/transactions/${randomUUID()}`, { date, amount, ...extra }).expect(201);
    await tx(-rub(8_000), { categoryId: home.id });
    await tx(-rub(500), { categoryId: food.id, articleId: food.articles[0]!.id }); // в строку статьи
    await tx(-rub(300), { categoryId: food.id, articleId: food.articles[1]!.id }); // статьи нет в плане → в категорию
    await tx(-rub(2_000), { categoryId: cat('Досуг').id }); // без плана → перерасход
    await tx(rub(3_000), { incomeTypeId: inc('Подработка').id });
    // Записана задним числом, до стартового баланса: в факте есть, деньги уже учтены в балансе
    await tx(-rub(100), { categoryId: food.id }, '2026-11-28');

    const { body } = await http.get('/periods/2026-11-25/summary').expect(200);
    const money = rub(20_000 - 8_000 - 500 - 300 - 2_000 + 3_000);
    const toPay = rub(11_930 - 8_000) + rub(8_000 - 500) + rub(4_000 - 300 - 100);
    expect(body.totals).toMatchObject({
      money,
      toPay,
      remainder: money - toPay,
      overspend: rub(2_000),
      variableIncomeLeft: rub(7_000),
    });
    expect(body.expenses.map((e: { name: string }) => e.name)).toEqual([
      'Жильё',
      'Еда',
      'Еда · Продукты',
      'Досуг',
    ]);
  });

  it('несуществующий период — 404, кривой ключ — 400', async () => {
    const { http } = await setup();
    await http.get('/periods/2026-11-26/summary').expect(404);
    await http.get('/periods/завтра/summary').expect(400);
  });
});

describe('операции', () => {
  it('PUT идемпотентен: повтор не создаёт дубль, правка меняет запись', async () => {
    const { http, cat } = await setup();
    const id = randomUUID();
    const body = {
      date: '2026-11-30',
      amount: -rub(390),
      categoryId: cat('Еда').id,
      comment: 'Ярче',
    };
    await http.put(`/transactions/${id}`, body).expect(201);
    await http.put(`/transactions/${id}`, body).expect(200);
    await http.put(`/transactions/${id}`, { ...body, amount: -rub(400) }).expect(200);

    const list = await http.get('/transactions?from=2026-11-25&to=2026-12-09').expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      id,
      amount: -rub(400),
      comment: 'Ярче',
      source: 'manual',
    });
  });

  it('удаление мягкое и повторяемое; деньги возвращаются', async () => {
    const { http, cat } = await setup();
    const id = randomUUID();
    await http.put(`/transactions/${id}`, {
      date: '2026-11-30',
      amount: -rub(1_000),
      categoryId: cat('Еда').id,
    });
    await http.del(`/transactions/${id}`).expect(204);
    await http.del(`/transactions/${id}`).expect(204);
    const s = await http.get('/periods/current/summary');
    expect(s.body.totals.money).toBe(rub(12_501));
    expect((await prisma.transaction.findUnique({ where: { id } }))?.deletedAt).not.toBeNull();
  });

  it('валидация: расход без категории, доход с категорией, ноль', async () => {
    const { http, cat, inc } = await setup();
    const put = (b: object) =>
      http.put(`/transactions/${randomUUID()}`, { date: '2026-11-30', ...b });
    const r1 = await put({ amount: -100 }).expect(400);
    expect(r1.body.issues[0].path).toBe('categoryId');
    await put({ amount: 100, incomeTypeId: inc('Зарплата').id, categoryId: cat('Еда').id }).expect(
      400,
    );
    await put({ amount: 0, categoryId: cat('Еда').id }).expect(400);
    // статья из другой категории
    await put({
      amount: -100,
      categoryId: cat('Еда').id,
      articleId: cat('Жильё').articles[0]!.id,
    }).expect(400);
  });

  it('чужие категории и операции недоступны', async () => {
    const a = await setup('a@example.com');
    const b = await setup('b@example.com');
    const id = randomUUID();
    await a.http
      .put(`/transactions/${id}`, { date: '2026-11-30', amount: -100, categoryId: a.cat('Еда').id })
      .expect(201);

    // B не может записать в свой бюджет категорию A
    await b.http
      .put(`/transactions/${randomUUID()}`, {
        date: '2026-11-30',
        amount: -100,
        categoryId: a.cat('Еда').id,
      })
      .expect(400);
    // B не может перехватить id операции A
    await b.http
      .put(`/transactions/${id}`, { date: '2026-11-30', amount: -100, categoryId: b.cat('Еда').id })
      .expect(404);
    await b.http.del(`/transactions/${id}`).expect(404);
    // и не видит бюджет A
    await request(app.getHttpServer())
      .get(`/api/budgets/${a.budgetId}/periods/current/summary`)
      .set('Cookie', b.at)
      .expect(404);
  });
});

describe('план', () => {
  it('повтор строки плана — 400; чужая категория — 400', async () => {
    const a = await setup('a@example.com');
    const b = await setup('b@example.com');
    const food = a.cat('Еда').id;
    await a.http
      .put('/periods/current/plan', {
        expenses: [
          { categoryId: food, amount: 100 },
          { categoryId: food, amount: 200 },
        ],
        incomes: [],
      })
      .expect(400);
    await b.http
      .put('/periods/current/plan', { expenses: [{ categoryId: food, amount: 100 }], incomes: [] })
      .expect(400);
  });

  it('копия с прошлого: суммы те же, неоплаченное переносится только у категорий с переносом', async () => {
    const { http, cat, inc } = await setup();
    const home = cat('Жильё'); // перенос включён
    const food = cat('Еда'); // без переноса
    await http
      .put('/periods/2026-11-10/plan', {
        expenses: [
          { categoryId: home.id, amount: rub(11_930) },
          { categoryId: food.id, amount: rub(12_000) },
        ],
        incomes: [{ incomeTypeId: inc('Зарплата').id, amount: rub(45_000) }],
      })
      .expect(200);
    await http.put(`/transactions/${randomUUID()}`, {
      date: '2026-11-12',
      amount: -rub(8_000),
      categoryId: home.id,
    });
    await http.put(`/transactions/${randomUUID()}`, {
      date: '2026-11-12',
      amount: -rub(5_000),
      categoryId: food.id,
    });

    const res = await http.post('/periods/2026-11-25/plan/copy-previous').expect(200);
    expect(res.body.expenses).toEqual(
      expect.arrayContaining([
        {
          categoryId: home.id,
          articleId: null,
          amount: rub(11_930 + 3_930),
          carriedOver: rub(3_930),
        },
        { categoryId: food.id, articleId: null, amount: rub(12_000), carriedOver: 0 },
      ]),
    );
    expect(res.body.incomes).toEqual([{ incomeTypeId: inc('Зарплата').id, amount: rub(45_000) }]);

    // Следующая копия не удваивает прошлый перенос: база = 11 930
    const next = await http.post('/periods/2026-12-10/plan/copy-previous').expect(200);
    expect(
      next.body.expenses.find((e: { categoryId: string }) => e.categoryId === home.id).amount,
    ).toBe(rub(11_930 + 11_930 + 3_930));
  });

  it('копия из выбранного периода и список источников', async () => {
    const { http, cat } = await setup();
    const food = cat('Еда');
    await http.put('/periods/2026-11-10/plan', {
      expenses: [{ categoryId: food.id, amount: rub(12_000) }],
      incomes: [],
    });
    await http.put('/periods/2026-11-25/plan', {
      expenses: [{ categoryId: food.id, amount: rub(5_000) }],
      incomes: [],
    });
    const src = (await http.get('/periods/2026-12-10/plan/copy-sources').expect(200)).body;
    expect(src.periods.map((p: { key: string }) => p.key)).toEqual(['2026-11-25', '2026-11-10']);
    expect(src.recommended).toBe('2026-11-10'); // тот же день зарплаты

    const res = await http
      .post('/periods/2026-12-10/plan/copy-previous?from=2026-11-10')
      .expect(200);
    expect(res.body.expenses).toEqual([
      { categoryId: food.id, articleId: null, amount: rub(12_000), carriedOver: 0 },
    ]);
    await http.post('/periods/2026-11-10/plan/copy-previous?from=2026-12-10').expect(400);
  });

  it('составить автоматически: средний факт периодов с тем же днём зарплаты', async () => {
    const { http, cat, inc } = await setup();
    const food = cat('Еда');
    await http.put(`/transactions/${randomUUID()}`, {
      date: '2026-11-12',
      amount: -rub(9_000),
      categoryId: food.id,
    });
    await http.put(`/transactions/${randomUUID()}`, {
      date: '2026-11-26',
      amount: -rub(3_333),
      categoryId: food.id,
    });
    await http.put(`/transactions/${randomUUID()}`, {
      date: '2026-11-26',
      amount: rub(45_000),
      incomeTypeId: inc('Зарплата').id,
    });
    const s = (await http.get('/periods/2026-12-25/plan/suggest').expect(200)).body;
    expect(s.sameDay).toBe(true);
    expect(s.basedOn.map((p: { key: string }) => p.key)).toEqual(['2026-11-25']);
    expect(s.expenses).toEqual([{ categoryId: food.id, articleId: null, amount: rub(3_400) }]);
    expect(s.incomes).toEqual([{ incomeTypeId: inc('Зарплата').id, amount: rub(45_000) }]);
  });

  it('правка плана сохраняет перенесённую часть', async () => {
    const { http, cat } = await setup();
    const home = cat('Жильё');
    await http.put('/periods/2026-11-10/plan', {
      expenses: [{ categoryId: home.id, amount: rub(1_000) }],
      incomes: [],
    });
    await http.post('/periods/2026-11-25/plan/copy-previous').expect(200);
    const res = await http
      .put('/periods/2026-11-25/plan', {
        expenses: [{ categoryId: home.id, amount: rub(1_500) }],
        incomes: [],
      })
      .expect(200);
    expect(res.body.expenses[0]).toMatchObject({ amount: rub(1_500), carriedOver: rub(1_000) });
  });
});

describe('экспорт', () => {
  it('CSV операций: BOM, «;», рубли с запятой, кавычки экранируются', async () => {
    const { http, cat } = await setup();
    await http
      .put(`/transactions/${randomUUID()}`, {
        date: '2026-11-30',
        amount: -52_764,
        categoryId: cat('Еда').id,
        comment: 'кофе; "латте"',
      })
      .expect(201);
    const res = await http.get('/export').expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const lines = res.text.split('\r\n');
    expect(lines[0]!.startsWith('\uFEFFДата;Вид')).toBe(true);
    expect(lines[1]).toBe('2026-11-30;Расход;Еда;;-527,64;Карта;"кофе; ""латте""";manual');
    await http.get('/export?kind=plans').expect(200);
  });
});
