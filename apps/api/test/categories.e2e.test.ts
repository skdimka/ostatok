import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogResponse, CategoriesResponse } from '@ostatok/shared';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;

async function setup(email = 'a@example.com') {
  const reg = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email, password: 'secret-password' });
  const at = (reg.headers['set-cookie'] as unknown as string[])
    .find((c) => c.startsWith('ostatok_at='))!
    .split(';')[0]!;
  const base = `/api/budgets/${reg.body.budgets[0].id as string}`;
  const http = {
    get: (p: string) =>
      request(app.getHttpServer())
        .get(base + p)
        .set('Cookie', at),
    send: (m: 'post' | 'put' | 'patch' | 'delete', p: string, b: object = {}) =>
      request(app.getHttpServer())
        [m](base + p)
        .set('Cookie', at)
        .send(b),
  };
  const cats = async () => ((await http.get('/categories')).body as CategoriesResponse).categories;
  return { http, cats };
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

describe('категории и статьи', () => {
  it('создание в конец, переименование, перенос, порядок, архив', async () => {
    const { http, cats } = await setup();
    const res = await http.send('post', '/categories', { name: 'Кошка', icon: '🐱' }).expect(201);
    const created = (res.body as CategoriesResponse).categories.find((c) => c.name === 'Кошка')!;
    expect(created).toMatchObject({ payOrder: 12, carryOver: false, archived: false });

    await http
      .send('patch', `/categories/${created.id}`, { carryOver: true, name: 'Котик' })
      .expect(200);
    await http.send('post', `/categories/${created.id}/articles`, { name: 'Корм' }).expect(201);

    // Котик — первым в порядке оплаты
    const ids = (await cats()).filter((c) => !c.archived).map((c) => c.id);
    await http
      .send('put', '/categories/order', {
        ids: [created.id, ...ids.filter((i) => i !== created.id)],
      })
      .expect(200);
    const after = await cats();
    expect(after[0]).toMatchObject({ name: 'Котик', carryOver: true, payOrder: 0 });
    expect(after[0]!.articles.map((a) => a.name)).toEqual(['Корм']);

    // Архив: пропадает из каталога (форм), но остаётся в редакторе
    await http.send('patch', `/categories/${created.id}`, { archived: true }).expect(200);
    const catalog = (await http.get('/catalog')).body as CatalogResponse;
    expect(catalog.categories.some((c) => c.id === created.id)).toBe(false);
    expect((await cats()).find((c) => c.id === created.id)!.archived).toBe(true);
  });

  it('порядок с чужой или пропущенной категорией — 400', async () => {
    const a = await setup('a@example.com');
    const b = await setup('b@example.com');
    const aIds = (await a.cats()).map((c) => c.id);
    const bIds = (await b.cats()).map((c) => c.id);
    await a.http.send('put', '/categories/order', { ids: [...aIds.slice(1), bIds[0]] }).expect(400);
    await b.http.send('patch', `/categories/${aIds[0]}`, { name: 'x' }).expect(404);
  });

  it('типы доходов: новый, «ожидается» переключается', async () => {
    const { http } = await setup();
    const res = await http
      .send('post', '/income-types', { name: 'Аренда', guaranteed: true })
      .expect(201);
    const t = (res.body as CategoriesResponse).incomeTypes.find((x) => x.name === 'Аренда')!;
    expect(t.guaranteed).toBe(true);
    const upd = await http
      .send('patch', `/income-types/${t.id}`, { guaranteed: false })
      .expect(200);
    expect(
      (upd.body as CategoriesResponse).incomeTypes.find((x) => x.id === t.id)!.guaranteed,
    ).toBe(false);
  });
});

describe('правила автокатегорий', () => {
  it('слово в нижнем регистре; повтор переписывает; удаление', async () => {
    const { http, cats } = await setup();
    const food = (await cats()).find((c) => c.name === 'Еда')!;
    const fun = (await cats()).find((c) => c.name === 'Досуг')!;
    const r = await http
      .send('put', '/rules', {
        pattern: 'Ярче',
        categoryId: food.id,
        articleId: food.articles[0]!.id,
      })
      .expect(200);
    expect(r.body).toMatchObject({ pattern: 'ярче', categoryId: food.id });
    await http.send('put', '/rules', { pattern: 'ярче', categoryId: fun.id }).expect(200);
    const list = (await http.get('/rules')).body;
    expect(list).toEqual([
      expect.objectContaining({ pattern: 'ярче', categoryId: fun.id, articleId: null }),
    ]);
    // статья не из той категории
    await http
      .send('put', '/rules', {
        pattern: 'кино',
        categoryId: fun.id,
        articleId: food.articles[0]!.id,
      })
      .expect(400);
    await http.send('delete', `/rules/${list[0].id}`).expect(204);
    expect((await http.get('/rules')).body).toEqual([]);
  });
});
