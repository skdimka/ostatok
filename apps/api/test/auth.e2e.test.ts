import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashToken } from '../src/auth/tokens';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;

const creds = { email: 'Dima@Example.com', password: 'secret-password', name: 'Дима' };

const cookie = (res: request.Response, name: string): string | undefined => {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith(`${name}=`))?.split(';')[0];
};
const rawValue = (c: string) => c.slice(c.indexOf('=') + 1);

async function register() {
  const res = await request(app.getHttpServer()).post('/api/auth/register').send(creds);
  expect(res.status).toBe(201);
  return { at: cookie(res, 'ostatok_at')!, rt: cookie(res, 'ostatok_rt')!, body: res.body };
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

describe('регистрация', () => {
  it('создаёт пользователя, личный бюджет и ставит httpOnly cookie', async () => {
    const res = await request(app.getHttpServer()).post('/api/auth/register').send(creds);
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'dima@example.com', name: 'Дима' });
    expect(res.body.budgets).toEqual([
      expect.objectContaining({ name: 'Личный', kind: 'personal', role: 'owner' }),
    ]);

    const set = (res.headers['set-cookie'] as unknown as string[]).join('\n');
    expect(set).toMatch(/ostatok_at=.*HttpOnly/);
    expect(set).toMatch(/ostatok_rt=.*Path=\/api\/auth.*HttpOnly/);
    expect(set).toMatch(/SameSite=Lax/);
  });

  it('стартовый набор: счёт, 11 категорий по порядку, 5 типов доходов', async () => {
    const { body } = await register();
    const budgetId = body.budgets[0].id;
    const cats = await prisma.category.findMany({
      where: { budgetId },
      orderBy: { payOrder: 'asc' },
    });
    expect(cats).toHaveLength(11);
    expect(cats[0]).toMatchObject({ name: 'Жильё', payOrder: 1, carryOver: true });
    expect(await prisma.incomeType.count({ where: { budgetId, guaranteed: true } })).toBe(2);
    expect(await prisma.account.count({ where: { budgetId } })).toBe(1);
  });

  it('тот же email (в другом регистре) — 409', async () => {
    await register();
    const res = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ ...creds, email: 'dima@EXAMPLE.com' });
    expect(res.status).toBe(409);
  });

  it('невалидные данные — 400 с полями', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ email: 'nope', password: '123' });
    expect(res.status).toBe(400);
    expect(res.body.issues.map((i: { path: string }) => i.path).sort()).toEqual([
      'email',
      'password',
    ]);
  });

  it('пароль не хранится в открытом виде', async () => {
    await register();
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'dima@example.com' } });
    expect(user.passwordHash).not.toContain(creds.password);
  });
});

describe('вход и /me', () => {
  it('без cookie — 401', async () => {
    expect((await request(app.getHttpServer()).get('/api/me')).status).toBe(401);
  });

  it('с access-cookie — профиль и бюджеты', async () => {
    const { at } = await register();
    const res = await request(app.getHttpServer()).get('/api/me').set('Cookie', at);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('dima@example.com');
  });

  it('неверный пароль и несуществующий email — одинаковый 401', async () => {
    await register();
    const wrong = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: creds.email, password: 'wrong-password' });
    const nobody = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'whatever-pass' });
    expect(wrong.status).toBe(401);
    expect(nobody.status).toBe(401);
    expect(wrong.body.message).toBe(nobody.body.message);
  });

  it('верный пароль — 200 и новые cookie', async () => {
    await register();
    const res = await request(app.getHttpServer()).post('/api/auth/login').send(creds);
    expect(res.status).toBe(200);
    expect(cookie(res, 'ostatok_at')).toBeDefined();
  });

  it('health открыт без входа', async () => {
    expect((await request(app.getHttpServer()).get('/api/health')).status).toBe(200);
  });
});

describe('refresh-токены', () => {
  it('ротация: новый токен работает, старый — нет', async () => {
    const { rt } = await register();
    const first = await request(app.getHttpServer()).post('/api/auth/refresh').set('Cookie', rt);
    expect(first.status).toBe(204);
    const rt2 = cookie(first, 'ostatok_rt')!;
    expect(rt2).not.toBe(rt);

    expect(
      (await request(app.getHttpServer()).post('/api/auth/refresh').set('Cookie', rt)).status,
    ).toBe(401);
    expect(
      (await request(app.getHttpServer()).post('/api/auth/refresh').set('Cookie', rt2)).status,
    ).toBe(204);
  });

  it('повтор старого токена после грейс-периода гасит все сессии', async () => {
    const { rt } = await register();
    const first = await request(app.getHttpServer()).post('/api/auth/refresh').set('Cookie', rt);
    const rt2 = cookie(first, 'ostatok_rt')!;

    // Имитируем: старый токен погашен минуту назад и кто-то пришёл с ним снова.
    await prisma.session.update({
      where: { refreshTokenHash: hashToken(rawValue(rt)) },
      data: { revokedAt: new Date(Date.now() - 60_000) },
    });
    expect(
      (await request(app.getHttpServer()).post('/api/auth/refresh').set('Cookie', rt)).status,
    ).toBe(401);
    // Легитимный новый токен тоже больше не работает.
    expect(
      (await request(app.getHttpServer()).post('/api/auth/refresh').set('Cookie', rt2)).status,
    ).toBe(401);
  });

  it('logout гасит refresh-токен', async () => {
    const { rt } = await register();
    expect(
      (await request(app.getHttpServer()).post('/api/auth/logout').set('Cookie', rt)).status,
    ).toBe(204);
    expect(
      (await request(app.getHttpServer()).post('/api/auth/refresh').set('Cookie', rt)).status,
    ).toBe(401);
  });

  it('в БД хранится только хеш refresh-токена', async () => {
    const { rt } = await register();
    const session = await prisma.session.findFirstOrThrow();
    expect(session.refreshTokenHash).toBe(hashToken(rawValue(rt)));
    expect(session.refreshTokenHash).not.toBe(rawValue(rt));
  });
});

describe('защита от перебора', () => {
  it('после 10 попыток входа в минуту — 429', async () => {
    process.env.THROTTLE_OFF = '0';
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        const res = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ email: 'x@example.com', password: 'wrong-pass' });
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses[10]).toBe(429);
    } finally {
      process.env.THROTTLE_OFF = '1';
    }
  });
});

describe('профиль и удаление аккаунта', () => {
  it('смена имени; удаление требует пароль и удаляет личный бюджет', async () => {
    const reg = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ email: 'del@example.com', password: 'secret-password' });
    const at = (reg.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('ostatok_at='))!
      .split(';')[0]!;
    const budgetId = reg.body.budgets[0].id as string;

    const renamed = await request(app.getHttpServer())
      .patch('/api/me')
      .set('Cookie', at)
      .send({ name: 'Дима' })
      .expect(200);
    expect(renamed.body.user.name).toBe('Дима');

    await request(app.getHttpServer())
      .delete('/api/me')
      .set('Cookie', at)
      .send({ password: 'wrong-password' })
      .expect(401);
    await request(app.getHttpServer())
      .delete('/api/me')
      .set('Cookie', at)
      .send({ password: 'secret-password' })
      .expect(204);
    expect(await prisma.user.count({ where: { email: 'del@example.com' } })).toBe(0);
    expect(await prisma.budget.count({ where: { id: budgetId } })).toBe(0);
  });
});

describe('смена пароля', () => {
  it('нужен текущий пароль; потом вход — только с новым', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ email: 'pw@example.com', password: 'secret-password' });
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'pw@example.com', password: 'secret-password' });
    const at = (login.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('ostatok_at='))!
      .split(';')[0]!;
    await request(app.getHttpServer())
      .post('/api/me/password')
      .set('Cookie', at)
      .send({ current: 'wrong-password', next: 'new-secret-password' })
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/me/password')
      .set('Cookie', at)
      .send({ current: 'secret-password', next: 'new-secret-password' })
      .expect(204);
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'pw@example.com', password: 'secret-password' })
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'pw@example.com', password: 'new-secret-password' })
      .expect(200);
  });
});
