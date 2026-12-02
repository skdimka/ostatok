import type { INestApplication } from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogResponse, SheetSyncStatus } from '@ostatok/shared';
import type { PrismaService } from '../src/prisma.service';
import { SheetSyncService } from '../src/sheet-sync/sheet-sync.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;
let server: Server;
let url: string;
let received: { secret: string; ops: Record<string, unknown>[] }[] = [];
let fail = false;

const rub = (r: number) => r * 100;

async function setup() {
  const reg = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email: 's@example.com', password: 'secret-password' });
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
  await http
    .post('/onboarding', { schedule: { kind: 'semiMonthly', day1: 10, day2: 25 }, balance: 0 })
    .expect(201);
  const catalog = (await http.get('/catalog').expect(200)).body as CatalogResponse;
  const cat = (n: string) => catalog.categories.find((c) => c.name === n)!;
  const inc = (n: string) => catalog.incomeTypes.find((t) => t.name === n)!;
  return { budgetId, http, cat, inc };
}

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (fail) {
        res.writeHead(500).end('<html>error</html>');
        return;
      }
      const b = JSON.parse(body);
      received.push(b);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, results: b.ops.map(() => 'ok') }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/exec`;
});
afterAll(async () => {
  server.close();
  await app.close();
});
beforeEach(async () => {
  await resetDb(prisma);
  received = [];
  fail = false;
});

describe('выгрузка в Google Таблицу', () => {
  it('добавление, правка и удаление доходят до таблицы; переводы — нет', async () => {
    const { budgetId, http, cat, inc } = await setup();
    const sync = app.get(SheetSyncService);
    await http.put('/sheet-sync', { url, enabled: true }).expect(400); // без проверки связи
    await http.put('/sheet-sync', { url, enabled: false }).expect(200);
    await http.post('/sheet-sync/test').expect(200);
    received = []; // проверка связи — пустая пачка
    const st = (await http.put('/sheet-sync', { url, enabled: true }).expect(200))
      .body as SheetSyncStatus;
    expect(st.script).toContain('SECRET');

    const id = randomUUID();
    await http.put(`/transactions/${id}`, {
      date: '2026-11-30',
      amount: -rub(740),
      categoryId: cat('Еда').id,
      comment: 'ярче',
    });
    await http.put(`/transactions/${randomUUID()}`, {
      date: '2026-11-30',
      amount: rub(1_660),
      incomeTypeId: inc('Подработка').id,
    });
    await sync.flush(budgetId);
    expect(received[0]!.ops).toEqual([
      {
        id,
        kind: 'exp',
        date: '2026-11-30',
        category: 'Еда',
        article: '',
        comment: 'ярче',
        amount: 740,
      },
      expect.objectContaining({ kind: 'inc', category: 'Подработка', amount: 1660 }),
    ]);
    expect(await prisma.sheetSyncJob.count()).toBe(0);

    // Правка: старые значения едут вместе — по ним найдётся строка без id
    await http.put(`/transactions/${id}`, {
      date: '2026-11-30',
      amount: -rub(800),
      categoryId: cat('Еда').id,
      comment: 'ярче',
    });
    await http.del(`/transactions/${id}`).expect(204);
    await sync.flush(budgetId);
    expect(received[1]!.ops).toEqual([
      {
        id,
        delete: true,
        old: { kind: 'exp', date: '2026-11-30', category: 'Еда', article: '', amount: 740 },
      },
    ]);
  });

  it('пока выключено — очередь не копится; ошибка — повтор позже', async () => {
    const { budgetId, http, cat } = await setup();
    const sync = app.get(SheetSyncService);
    await http.put(`/transactions/${randomUUID()}`, {
      date: '2026-11-30',
      amount: -rub(100),
      categoryId: cat('Еда').id,
    });
    expect(await prisma.sheetSyncJob.count()).toBe(0);

    await http.put('/sheet-sync', { url, enabled: false }).expect(200);
    await http.post('/sheet-sync/test').expect(200);
    await http.put('/sheet-sync', { url, enabled: true }).expect(200);
    await http.put(`/transactions/${randomUUID()}`, {
      date: '2026-11-30',
      amount: -rub(200),
      categoryId: cat('Еда').id,
    });
    fail = true;
    await sync.flush(budgetId);
    const job = await prisma.sheetSyncJob.findFirstOrThrow();
    expect(job.attempts).toBe(1);
    expect(job.nextAt.getTime()).toBeGreaterThan(Date.now());
    const st = (await http.get('/sheet-sync').expect(200)).body as SheetSyncStatus;
    expect(st).toMatchObject({ pending: 1, lastError: expect.stringContaining('HTTP 500') });
  });
});
