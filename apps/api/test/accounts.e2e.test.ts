import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AccountDto, CatalogResponse, ClosePreview } from '@ostatok/shared';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;

const rub = (r: number) => r * 100;

/** Онбординг 30.11.2026: 2 ЗП 10 и 25, на карте 10 000. */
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
    patch: (p: string, b: object) =>
      request(app.getHttpServer())
        .patch(base + p)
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
  const card = ((await http.get('/accounts')).body as AccountDto[])[0]!;
  const cat = (n: string) => catalog.categories.find((c) => c.name === n)!;
  const inc = (n: string) => catalog.incomeTypes.find((t) => t.name === n)!;
  return { at, budgetId, http, card, cat, inc };
}

const money = async (http: Awaited<ReturnType<typeof setup>>['http']) =>
  (await http.get('/periods/current/summary')).body.totals.money as number;

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb(prisma);
});

describe('счета', () => {
  it('новый накопительный счёт по умолчанию не входит в остаток', async () => {
    const { http, card } = await setup();
    expect(card).toMatchObject({ name: 'Карта', balance: rub(10_000), includeInRemainder: true });
    const res = await http
      .post('/accounts', { name: 'Подушка', type: 'savings', balance: rub(50_000) })
      .expect(201);
    expect(res.body).toMatchObject({ includeInRemainder: false, balance: rub(50_000) });
    expect(await money(http)).toBe(rub(10_000));

    // Наличные входят в остаток
    await http
      .post('/accounts', { name: 'Наличные', type: 'cash', balance: rub(1_500) })
      .expect(201);
    expect(await money(http)).toBe(rub(11_500));
  });

  it('последний счёт нельзя убрать в архив', async () => {
    const { http, card } = await setup();
    await http.patch(`/accounts/${card.id}`, { archived: true }).expect(400);
  });
});

describe('переводы', () => {
  it('перевод в подушку уменьшает «Деньги сейчас», но не план и не факт', async () => {
    const { http, card } = await setup();
    const savings = (await http.post('/accounts', { name: 'Подушка', type: 'savings', balance: 0 }))
      .body as AccountDto;
    const id = randomUUID();
    const body = {
      fromAccountId: card.id,
      toAccountId: savings.id,
      amount: rub(3_000),
      date: '2026-11-30',
    };
    await http.put(`/transfers/${id}`, body).expect(201);
    await http.put(`/transfers/${id}`, { ...body, amount: rub(2_000) }).expect(200); // правка, не дубль

    const accounts = (await http.get('/accounts')).body as AccountDto[];
    expect(accounts.find((a) => a.id === card.id)!.balance).toBe(rub(8_000));
    expect(accounts.find((a) => a.id === savings.id)!.balance).toBe(rub(2_000));
    const s = (await http.get('/periods/current/summary')).body;
    expect(s.totals).toMatchObject({ money: rub(8_000), spent: 0 });

    // Половину перевода нельзя править или удалить как обычную операцию
    const legs = (await http.get('/transactions?from=2026-11-25&to=2026-12-09')).body;
    expect(legs).toHaveLength(2);
    expect(legs[0].transferId).toBe(id);
    await http.del(`/transactions/${legs[0].id}`).expect(400);

    await http.del(`/transfers/${id}`).expect(204);
    expect(await money(http)).toBe(rub(10_000));
  });

  it('перевод на тот же счёт — 400; чужой счёт — 404', async () => {
    const a = await setup('a@example.com');
    const b = await setup('b@example.com');
    await a.http
      .put(`/transfers/${randomUUID()}`, {
        fromAccountId: a.card.id,
        toAccountId: a.card.id,
        amount: 100,
        date: '2026-11-30',
      })
      .expect(400);
    await a.http
      .put(`/transfers/${randomUUID()}`, {
        fromAccountId: a.card.id,
        toAccountId: b.card.id,
        amount: 100,
        date: '2026-11-30',
      })
      .expect(404);
  });
});

describe('сверка', () => {
  it('в банке меньше — корректировка расходом на выбранную категорию', async () => {
    const { http, card, cat } = await setup();
    const res = await http
      .post(`/accounts/${card.id}/reconciliations`, {
        method: 'manual',
        actual: rub(9_400),
        adjustment: { categoryId: cat('Прочее').id },
      })
      .expect(201);
    expect(res.body).toMatchObject({ expected: rub(10_000), actual: rub(9_400), diff: -rub(600) });
    expect(await money(http)).toBe(rub(9_400));
    const ops = (await http.get('/transactions?from=2026-11-25&to=2026-12-09')).body;
    expect(ops[0]).toMatchObject({ amount: -rub(600), source: 'reconciliation' });
  });

  it('в банке больше — корректировка доходом; «разберусь позже» — без операции', async () => {
    const { http, card, inc } = await setup();
    await http
      .post(`/accounts/${card.id}/reconciliations`, {
        method: 'manual',
        actual: rub(10_200),
        adjustment: { incomeTypeId: inc('Другое').id },
      })
      .expect(201);
    expect(await money(http)).toBe(rub(10_200));

    const later = await http
      .post(`/accounts/${card.id}/reconciliations`, { method: 'manual', actual: rub(10_000) })
      .expect(201);
    expect(later.body).toMatchObject({ diff: -rub(200), adjustmentTransactionId: null });
    expect(await money(http)).toBe(rub(10_200));
    const acc = ((await http.get('/accounts')).body as AccountDto[])[0]!;
    expect(acc.lastReconciledAt).not.toBeNull();
  });

  it('поправить стартовый баланс: деньги сходятся, операций и факта не добавляется', async () => {
    const { http, card } = await setup();
    const res = await http
      .post(`/accounts/${card.id}/reconciliations`, {
        method: 'manual',
        actual: rub(8_000),
        fixStart: true,
      })
      .expect(201);
    expect(res.body).toMatchObject({ diff: -rub(2_000), adjustmentTransactionId: null });
    expect(await money(http)).toBe(rub(8_000));
    const ops = (await http.get('/transactions?from=2026-11-25&to=2026-12-09')).body;
    expect(ops).toHaveLength(0);
  });

  it('корректировка без категории — 400', async () => {
    const { http, card } = await setup();
    await http
      .post(`/accounts/${card.id}/reconciliations`, {
        method: 'manual',
        actual: rub(9_000),
        adjustment: {},
      })
      .expect(400);
  });
});

describe('закрытие периода', () => {
  it('итоги, перенос выбранного неоплаченного и подушка', async () => {
    const { http, card, cat, inc } = await setup();
    const savings = (await http.post('/accounts', { name: 'Подушка', type: 'savings', balance: 0 }))
      .body as AccountDto;
    const home = cat('Жильё');
    const food = cat('Еда');
    await http.put('/periods/current/plan', {
      expenses: [
        { categoryId: home.id, amount: rub(12_000) },
        { categoryId: food.id, amount: rub(5_000) },
      ],
      incomes: [],
    });
    await http.put(`/transactions/${randomUUID()}`, {
      date: '2026-11-30',
      amount: -rub(8_000),
      categoryId: home.id,
    });
    await http.put(`/transactions/${randomUUID()}`, {
      date: '2026-11-30',
      amount: rub(1_000),
      incomeTypeId: inc('Подработка').id,
    });

    const preview = (await http.get('/periods/current/close').expect(200)).body as ClosePreview;
    expect(preview).toMatchObject({ income: rub(1_000), expense: rub(8_000), money: rub(3_000) });
    expect(preview.unpaid).toEqual([
      expect.objectContaining({ categoryId: home.id, amount: rub(4_000), carryOver: true }),
      expect.objectContaining({ categoryId: food.id, amount: rub(5_000), carryOver: false }),
    ]);

    await http
      .post('/periods/current/close', {
        carry: [{ categoryId: home.id }],
        save: { fromAccountId: card.id, toAccountId: savings.id, amount: rub(500) },
      })
      .expect(200);

    // Следующий период: перенесённое в плане с пометкой
    const next = (await http.get('/periods/2026-12-10/plan')).body;
    expect(next.expenses).toEqual([
      { categoryId: home.id, articleId: null, amount: rub(4_000), carriedOver: rub(4_000) },
    ]);
    expect(await money(http)).toBe(rub(2_500));

    // Повторно закрыть нельзя; сводка знает, что период закрыт
    await http.post('/periods/current/close', { carry: [] }).expect(409);
    expect((await http.get('/periods/current/summary')).body.closed).toBe(true);

    // «Скопировать с прошлого» учитывает выбор при закрытии: еду не переносили
    const copy = (await http.post('/periods/2026-12-10/plan/copy-previous').expect(200)).body;
    const byCat = Object.fromEntries(
      copy.expenses.map((e: { categoryId: string; amount: number }) => [e.categoryId, e.amount]),
    );
    expect(byCat).toEqual({ [home.id]: rub(12_000 + 4_000), [food.id]: rub(5_000) });
  });

  it('перенести можно только неоплаченное; будущий период не закрыть', async () => {
    const { http, cat } = await setup();
    await http
      .post('/periods/current/close', { carry: [{ categoryId: cat('Еда').id }] })
      .expect(400);
    await http.post('/periods/2026-12-10/close', { carry: [] }).expect(400);
  });

  it('главная подсказывает закрыть прошлый период, если в нём были данные', async () => {
    const { http, cat } = await setup();
    expect((await http.get('/periods/current/summary')).body.previousNeedsClose).toBe(false);
    await http.put('/periods/2026-11-10/plan', {
      expenses: [{ categoryId: cat('Еда').id, amount: rub(1_000) }],
      incomes: [],
    });
    expect((await http.get('/periods/current/summary')).body.previousNeedsClose).toBe(true);
    await http.post('/periods/2026-11-10/close', { carry: [] }).expect(200);
    expect((await http.get('/periods/current/summary')).body.previousNeedsClose).toBe(false);
  });
});
