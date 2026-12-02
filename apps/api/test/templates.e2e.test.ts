import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogResponse, PlanResponse, TemplateDto } from '@ostatok/shared';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;
const rub = (r: number) => r * 100;

async function setup() {
  const reg = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email: 'a@example.com', password: 'secret-password' });
  const at = (reg.headers['set-cookie'] as unknown as string[])
    .find((c) => c.startsWith('ostatok_at='))!
    .split(';')[0]!;
  const base = `/api/budgets/${reg.body.budgets[0].id as string}`;
  const http = {
    get: (p: string) =>
      request(app.getHttpServer())
        .get(base + p)
        .set('Cookie', at),
    send: (m: 'post' | 'put' | 'delete', p: string, b: object = {}) =>
      request(app.getHttpServer())
        [m](base + p)
        .set('Cookie', at)
        .send(b),
  };
  await http
    .send('post', '/onboarding', {
      schedule: { kind: 'semiMonthly', day1: 10, day2: 25, shift: 'before' },
      balance: 0,
    })
    .expect(201);
  const catalog = (await http.get('/catalog')).body as CatalogResponse;
  const cat = (n: string) => catalog.categories.find((c) => c.name === n)!;
  return { http, cat };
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

describe('шаблоны плана', () => {
  it('«из шаблонов»: квартира поровну, интернет во второй период, день × дни', async () => {
    const { http, cat } = await setup();
    const home = cat('Жильё');
    const flat = home.articles.find((a) => a.name.startsWith('Аренда'))!;
    const net = home.articles.find((a) => a.name === 'Интернет')!;
    await http
      .send('post', '/templates', {
        categoryId: home.id,
        articleId: flat.id,
        amount: rub(26_000),
        recurrence: 'month',
      })
      .expect(201);
    await http
      .send('post', '/templates', {
        categoryId: home.id,
        articleId: net.id,
        amount: rub(630),
        recurrence: 'month',
        split: 'second',
      })
      .expect(201);
    const list = (
      await http
        .send('post', '/templates', {
          categoryId: cat('Накопления').id,
          amount: rub(100),
          recurrence: 'day',
        })
        .expect(201)
    ).body as TemplateDto[];
    // Текущий 25.11 – 09.12: второй период ноября, 15 дней
    expect(list.map((t) => t.currentShare)).toEqual([rub(13_000), rub(630), rub(1_500)]);

    const plan = (await http.send('post', '/periods/2026-12-10/plan/apply-templates').expect(200))
      .body as PlanResponse;
    expect(plan.expenses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ articleId: flat.id, amount: rub(13_000) }),
        expect.objectContaining({ categoryId: cat('Накопления').id, amount: rub(1_500) }),
      ]),
    );
    expect(plan.expenses.some((e) => e.articleId === net.id)).toBe(false); // интернет — 25-го

    // Повторное применение не удваивает
    const again = (await http.send('post', '/periods/2026-12-10/plan/apply-templates').expect(200))
      .body as PlanResponse;
    expect(again.expenses).toEqual(plan.expenses);

    // Доли для шторки выбора
    const shares = (await http.get('/periods/2026-12-10/plan/templates').expect(200)).body as {
      items: { articleId: string | null; share: number }[];
    };
    expect(shares.items.find((x) => x.articleId === flat.id)?.share).toBe(rub(13_000));
    expect(shares.items.some((x) => x.articleId === net.id)).toBe(false);
  });

  it('своё деление: 18 000 + 8 000; больше всей суммы — 400', async () => {
    const { http, cat } = await setup();
    const home = cat('Жильё');
    const list = (
      await http
        .send('post', '/templates', {
          categoryId: home.id,
          amount: rub(26_000),
          recurrence: 'month',
          split: 'custom',
          firstAmount: rub(18_000),
        })
        .expect(201)
    ).body as TemplateDto[];
    // текущий 25.11 — второй период ноября
    expect(list[0]).toMatchObject({ firstAmount: rub(18_000), currentShare: rub(8_000) });
    const plan = (await http.send('post', '/periods/2026-12-10/plan/apply-templates').expect(200))
      .body as PlanResponse;
    expect(plan.expenses).toEqual([expect.objectContaining({ amount: rub(18_000) })]);
    await http
      .send('post', '/templates', {
        categoryId: home.id,
        amount: rub(26_000),
        recurrence: 'month',
        split: 'custom',
        firstAmount: rub(30_000),
      })
      .expect(400);
  });

  it('«в год» без месяца — 400', async () => {
    const { http, cat } = await setup();
    await http
      .send('post', '/templates', { categoryId: cat('Прочее').id, amount: 100, recurrence: 'year' })
      .expect(400);
  });

  it('закрытие периода заполняет пустой план следующего шаблонами поверх переноса', async () => {
    const { http, cat } = await setup();
    const home = cat('Жильё');
    await http.send('put', '/periods/current/plan', {
      expenses: [{ categoryId: home.id, amount: rub(1_000) }],
      incomes: [],
    });
    await http
      .send('post', '/templates', { categoryId: home.id, amount: rub(26_000), recurrence: 'month' })
      .expect(201);
    await http
      .send('post', '/periods/current/close', { carry: [{ categoryId: home.id }] })
      .expect(200);
    const next = (await http.get('/periods/2026-12-10/plan')).body as PlanResponse;
    expect(next.expenses).toEqual([
      {
        categoryId: home.id,
        articleId: null,
        amount: rub(1_000 + 13_000),
        carriedOver: rub(1_000),
      },
    ]);
  });
});
