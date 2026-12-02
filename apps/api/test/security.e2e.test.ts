import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogResponse } from '@ostatok/shared';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;

async function user(email: string) {
  const reg = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email, password: 'secret-password' });
  const at = (reg.headers['set-cookie'] as unknown as string[])
    .find((c) => c.startsWith('ostatok_at='))!
    .split(';')[0]!;
  const budgetId = reg.body.budgets[0].id as string;
  const call = (method: 'get' | 'put' | 'post' | 'patch' | 'delete', path: string, body?: object) =>
    request(app.getHttpServer())[method](`/api${path}`).set('Cookie', at).send(body);
  await call('post', `/budgets/${budgetId}/onboarding`, {
    schedule: { kind: 'semiMonthly', day1: 10, day2: 25 },
    balance: 100_000,
  }).expect(201);
  const catalog = (await call('get', `/budgets/${budgetId}/catalog`)).body as CatalogResponse;
  return { budgetId, call, catalog };
}

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => resetDb(prisma));

describe('изоляция бюджетов', () => {
  it('чужой бюджет не читается и не меняется', async () => {
    const alice = await user('alice@example.com');
    const bob = await user('bob@example.com');
    const a = `/budgets/${alice.budgetId}`;
    for (const path of [
      '/catalog',
      '/accounts',
      '/periods/current/summary',
      '/goals',
      '/rules',
      '/sheet-sync',
      '/reports?from=2026-11-01&to=2026-11-30',
    ]) {
      const r = await bob.call('get', a + path);
      expect([403, 404], `${path}: ${r.status}`).toContain(r.status);
    }
    await bob
      .call('put', `${a}/transactions/${randomUUID()}`, {
        date: '2026-11-30',
        amount: -100,
        categoryId: alice.catalog.categories[0]!.id,
      })
      .expect((r) => expect([403, 404]).toContain(r.status));
  });

  it('id чужих счетов и категорий в своём бюджете не принимаются', async () => {
    const alice = await user('alice@example.com');
    const bob = await user('bob@example.com');
    const b = `/budgets/${bob.budgetId}`;
    // Чужая категория
    await bob
      .call('put', `${b}/transactions/${randomUUID()}`, {
        date: '2026-11-30',
        amount: -100,
        categoryId: alice.catalog.categories[0]!.id,
      })
      .expect((r) => expect([400, 404]).toContain(r.status));
    // Чужой счёт
    await bob
      .call('put', `${b}/transactions/${randomUUID()}`, {
        date: '2026-11-30',
        amount: -100,
        categoryId: bob.catalog.categories[0]!.id,
        accountId: alice.catalog.accounts[0]!.id,
      })
      .expect((r) => expect([400, 404]).toContain(r.status));
    // Чужая операция по id — не перезаписать
    const id = randomUUID();
    await alice
      .call('put', `/budgets/${alice.budgetId}/transactions/${id}`, {
        date: '2026-11-30',
        amount: -500,
        categoryId: alice.catalog.categories[0]!.id,
      })
      .expect(201);
    await bob
      .call('put', `${b}/transactions/${id}`, {
        date: '2026-11-30',
        amount: -1,
        categoryId: bob.catalog.categories[0]!.id,
      })
      .expect(404);
    expect((await prisma.transaction.findUniqueOrThrow({ where: { id } })).amount).toBe(-500n);
  });

  it('без входа — 401; SQL в параметрах — просто текст', async () => {
    await request(app.getHttpServer()).get('/api/me').expect(401);
    const bob = await user('bob@example.com');
    const r = await bob.call(
      'get',
      `/budgets/${bob.budgetId}/transactions?from=2026-11-01&to=2026-11-30&q=${encodeURIComponent('\'; DROP TABLE "Transaction"; --')}`,
    );
    expect([200, 400]).toContain(r.status);
    expect(await prisma.transaction.count()).toBeGreaterThanOrEqual(0); // таблица на месте
  });
});
