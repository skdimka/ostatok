import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;

async function signUp(email: string) {
  const res = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email, password: 'secret-password' });
  const at = (res.headers['set-cookie'] as unknown as string[])
    .find((c) => c.startsWith('ostatok_at='))!
    .split(';')[0]!;
  return { at, budgetId: res.body.budgets[0].id as string, userId: res.body.user.id as string };
}

const semi = { kind: 'semiMonthly', day1: 10, day2: 25, shift: 'before' };

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb(prisma);
});

describe('онбординг', () => {
  it('до онбординга графика нет', async () => {
    const { at, budgetId } = await signUp('a@example.com');
    const res = await request(app.getHttpServer())
      .get(`/api/budgets/${budgetId}/schedule`)
      .set('Cookie', at);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ today: '2026-11-30', current: null, upcoming: [] });
    const me = await request(app.getHttpServer()).get('/api/me').set('Cookie', at);
    expect(me.body.budgets[0].onboarded).toBe(false);
  });

  it('2 ЗП 10 и 25: текущий период 25.11 – 09.12, имя и баланс сохранены', async () => {
    const { at, budgetId, userId } = await signUp('a@example.com');
    const res = await request(app.getHttpServer())
      .post(`/api/budgets/${budgetId}/onboarding`)
      .set('Cookie', at)
      .send({ name: 'Дима', schedule: semi, balance: 1_250_100 });
    expect(res.status).toBe(201);
    expect(res.body.current).toEqual({
      key: '2026-11-25',
      start: '2026-11-25',
      end: '2026-12-09',
      days: 15,
      shifted: false,
    });
    expect(res.body.upcoming.map((p: { start: string }) => p.start)).toEqual([
      '2026-11-25',
      '2026-12-10',
      '2026-12-25',
      '2026-12-30', // 10.01.2027 — воскресенье, 1–8 января и 31.12 нерабочие
    ]);

    const account = await prisma.account.findFirstOrThrow({ where: { budgetId } });
    expect(account.initialBalance).toBe(1_250_100n);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).name).toBe('Дима');
    const me = await request(app.getHttpServer()).get('/api/me').set('Cookie', at);
    expect(me.body.budgets[0].onboarded).toBe(true);
  });

  it('одинаковые дни выплаты — 400', async () => {
    const { at, budgetId } = await signUp('a@example.com');
    const res = await request(app.getHttpServer())
      .post(`/api/budgets/${budgetId}/onboarding`)
      .set('Cookie', at)
      .send({ schedule: { ...semi, day2: 10 }, balance: 0 });
    expect(res.status).toBe(400);
    expect(res.body.issues[0].path).toBe('schedule.day2');
  });

  it('повторный онбординг заменяет график, а не копит версии', async () => {
    const { at, budgetId } = await signUp('a@example.com');
    for (const schedule of [semi, { kind: 'monthly', day1: 5, shift: 'before' }]) {
      await request(app.getHttpServer())
        .post(`/api/budgets/${budgetId}/onboarding`)
        .set('Cookie', at)
        .send({ schedule, balance: 0 });
    }
    expect(await prisma.periodScheduleVersion.count({ where: { budgetId } })).toBe(1);
  });
});

describe('смена графика', () => {
  it('по умолчанию — со следующего периода, текущий не меняется', async () => {
    const { at, budgetId } = await signUp('a@example.com');
    await request(app.getHttpServer())
      .post(`/api/budgets/${budgetId}/onboarding`)
      .set('Cookie', at)
      .send({ schedule: semi, balance: 0 });
    const res = await request(app.getHttpServer())
      .put(`/api/budgets/${budgetId}/schedule`)
      .set('Cookie', at)
      .send({ schedule: { kind: 'monthly', day1: 10, shift: 'before' } });
    expect(res.status).toBe(200);
    expect(res.body.current).toMatchObject({ start: '2026-11-25', end: '2026-12-09' });
    expect(res.body.versions.map((v: { effectiveFrom: string }) => v.effectiveFrom)).toEqual([
      '2026-09-01',
      '2026-12-10',
    ]);
    expect(res.body.upcoming[1]).toMatchObject({ start: '2026-12-10', end: '2026-12-29' });
  });
});

describe('доступ', () => {
  it('чужой бюджет — 404, кривой id — 400', async () => {
    const alice = await signUp('alice@example.com');
    const bob = await signUp('bob@example.com');
    const res = await request(app.getHttpServer())
      .get(`/api/budgets/${alice.budgetId}/schedule`)
      .set('Cookie', bob.at);
    expect(res.status).toBe(404);
    const bad = await request(app.getHttpServer())
      .get('/api/budgets/not-a-uuid/schedule')
      .set('Cookie', bob.at);
    expect(bad.status).toBe(400);
  });

  it('наблюдатель видит график, но не меняет — 403', async () => {
    const alice = await signUp('alice@example.com');
    const bob = await signUp('bob@example.com');
    await prisma.budgetMember.create({
      data: { budgetId: alice.budgetId, userId: bob.userId, role: 'viewer' },
    });
    expect(
      (
        await request(app.getHttpServer())
          .get(`/api/budgets/${alice.budgetId}/schedule`)
          .set('Cookie', bob.at)
      ).status,
    ).toBe(200);
    const put = await request(app.getHttpServer())
      .put(`/api/budgets/${alice.budgetId}/schedule`)
      .set('Cookie', bob.at)
      .send({ schedule: semi });
    expect(put.status).toBe(403);
  });
});

describe('часовой пояс бюджета', () => {
  it('онбординг сохраняет пояс браузера; PATCH меняет; несуществующий — 400', async () => {
    const { at, budgetId } = await signUp('tz@example.com');
    await request(app.getHttpServer())
      .post(`/api/budgets/${budgetId}/onboarding`)
      .set('Cookie', at)
      .send({ schedule: semi, balance: 0, timezone: 'Asia/Tomsk' })
      .expect(201);
    const me = await request(app.getHttpServer()).get('/api/me').set('Cookie', at);
    expect(me.body.budgets[0].timezone).toBe('Asia/Tomsk');

    await request(app.getHttpServer())
      .patch(`/api/budgets/${budgetId}`)
      .set('Cookie', at)
      .send({ timezone: 'Europe/Moscow' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/budgets/${budgetId}`)
      .set('Cookie', at)
      .send({ timezone: 'Mars/Base' })
      .expect(400);

    // Валюта — только отображение
    await request(app.getHttpServer())
      .patch(`/api/budgets/${budgetId}`)
      .set('Cookie', at)
      .send({ currency: 'KZT' })
      .expect(200);
    const me2 = await request(app.getHttpServer()).get('/api/me').set('Cookie', at);
    expect(me2.body.budgets[0].currency).toBe('KZT');
    await request(app.getHttpServer())
      .patch(`/api/budgets/${budgetId}`)
      .set('Cookie', at)
      .send({ currency: 'BTC' })
      .expect(400);
  });
});

describe('производственный календарь', () => {
  it('ЗП 10.01.2027 (вс) уходит на 30.12.2026: 31.12 и 1–8 января нерабочие', async () => {
    const { at, budgetId } = await signUp('cal@example.com');
    await request(app.getHttpServer())
      .post(`/api/budgets/${budgetId}/onboarding`)
      .set('Cookie', at)
      .send({ schedule: semi, balance: 0 })
      .expect(201);
    const res = await request(app.getHttpServer())
      .get(`/api/budgets/${budgetId}/schedule`)
      .set('Cookie', at)
      .expect(200);
    expect(res.body.upcoming.map((p: { key: string; start: string }) => [p.key, p.start])).toEqual([
      ['2026-11-25', '2026-11-25'],
      ['2026-12-10', '2026-12-10'],
      ['2026-12-25', '2026-12-25'],
      ['2027-01-10', '2026-12-30'],
    ]);
    expect(res.body.holidays).toContainEqual({ date: '2027-02-20', isWorkday: true });
  });
});

describe('праздники можно не учитывать', () => {
  it('holidays: false — 10.01.2027 (вс) сдвигается только с выходных, на пятницу 08.01', async () => {
    const { at, budgetId } = await signUp('nohol@example.com');
    await request(app.getHttpServer())
      .post(`/api/budgets/${budgetId}/onboarding`)
      .set('Cookie', at)
      .send({ schedule: { ...semi, holidays: false }, balance: 0 })
      .expect(201);
    const res = await request(app.getHttpServer())
      .get(`/api/budgets/${budgetId}/schedule`)
      .set('Cookie', at);
    expect(res.body.upcoming[3]).toMatchObject({ key: '2027-01-10', start: '2027-01-08' });
    expect(res.body.versions[0].schedule).toMatchObject({ holidays: false, shift: 'before' });
  });

  it('5 и 20 числа, «позже»: 20.12.2026 (вс) → понедельник 21.12', async () => {
    const { at, budgetId } = await signUp('later@example.com');
    const res = await request(app.getHttpServer())
      .post(`/api/budgets/${budgetId}/onboarding`)
      .set('Cookie', at)
      .send({ schedule: { kind: 'semiMonthly', day1: 5, day2: 20, shift: 'after' }, balance: 0 })
      .expect(201);
    expect(res.body.upcoming.map((p: { start: string }) => p.start)).toEqual([
      '2026-11-20',
      '2026-12-07', // 05.12 — суббота → понедельник
      '2026-12-21', // 20.12 — воскресенье → понедельник
      '2027-01-11', // 05.01 — праздники до 08.01, 09–10 — выходные
    ]);
  });
});
