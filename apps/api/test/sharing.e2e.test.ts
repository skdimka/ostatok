import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { InviteDto, MeResponse, MemberDto, WishDto } from '@ostatok/shared';
import type { PrismaService } from '../src/prisma.service';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;

async function user(email: string, onboard = true) {
  const reg = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email, password: 'secret-password' });
  const at = (reg.headers['set-cookie'] as unknown as string[])
    .find((c) => c.startsWith('ostatok_at='))!
    .split(';')[0]!;
  const personal = reg.body.budgets[0].id as string;
  const r = (m: 'get' | 'post' | 'patch' | 'delete', p: string, b?: object) =>
    request(app.getHttpServer())[m](`/api${p}`).set('Cookie', at).send(b);
  if (onboard)
    await r('post', `/budgets/${personal}/onboarding`, {
      schedule: { kind: 'semiMonthly', day1: 10, day2: 25, shift: 'before' },
      balance: 0,
      timezone: 'Asia/Tomsk',
    }).expect(201);
  return { r, personal, id: reg.body.user.id as string };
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

describe('общий бюджет', () => {
  it('создание, приглашение, вступление; личные бюджеты не видны друг другу', async () => {
    const a = await user('a@example.com');
    const b = await user('b@example.com');
    const shared = (await a.r('post', '/budgets', { name: 'Мы' }).expect(201)).body.id as string;

    const me = (await a.r('get', '/me')).body as MeResponse;
    expect(me.budgets.find((x) => x.id === shared)).toMatchObject({
      kind: 'shared',
      role: 'owner',
      onboarded: true, // график скопирован из личного
      timezone: 'Asia/Tomsk',
    });
    const sched = (await a.r('get', `/budgets/${shared}/schedule`)).body;
    expect(sched.current.key).toBe('2026-11-25');

    const inv = (await a.r('post', `/budgets/${shared}/invites`, { role: 'editor' }).expect(201))
      .body as InviteDto;
    expect((await b.r('get', `/invites/${inv.token}`).expect(200)).body).toMatchObject({
      budgetName: 'Мы',
      role: 'editor',
      valid: true,
    });
    expect((await b.r('post', `/invites/${inv.token}/accept`).expect(200)).body).toEqual({
      budgetId: shared,
    });
    // Повторно — уже участник, не ошибка; чужому — ссылка использована
    await b.r('post', `/invites/${inv.token}/accept`).expect(200);
    const c = await user('c@example.com');
    await c.r('post', `/invites/${inv.token}/accept`).expect(410);

    const members = (await b.r('get', `/budgets/${shared}/members`).expect(200))
      .body as MemberDto[];
    expect(members.map((m) => [m.email, m.role, m.isYou])).toEqual([
      ['a@example.com', 'owner', false],
      ['b@example.com', 'editor', true],
    ]);

    // Личное — только своё
    await a.r('get', `/budgets/${b.personal}/periods/current/summary`).expect(404);
    await b.r('get', `/budgets/${a.personal}/periods/current/summary`).expect(404);
    // В личный бюджет не пригласить
    await a.r('post', `/budgets/${a.personal}/invites`, {}).expect(400);
  });

  it('просмотр: голосует, но не добавляет; выход и последний владелец', async () => {
    const a = await user('a@example.com');
    const b = await user('b@example.com');
    const shared = (await a.r('post', '/budgets', { name: 'Мы' })).body.id as string;
    const inv = (await a.r('post', `/budgets/${shared}/invites`, { role: 'viewer' }))
      .body as InviteDto;
    await b.r('post', `/invites/${inv.token}/accept`).expect(200);

    const wishes = (
      await a
        .r('post', `/budgets/${shared}/wishes`, {
          title: 'Кофемашина',
          price: 1_800_000,
          priority: 1,
        })
        .expect(201)
    ).body as WishDto[];
    await b.r('post', `/budgets/${shared}/wishes`, { title: 'Нельзя' }).expect(403);
    const voted = (await b.r('post', `/budgets/${shared}/wishes/${wishes[0]!.id}/vote`).expect(200))
      .body as WishDto[];
    expect(voted[0]).toMatchObject({ votes: 1, votedByMe: true, createdBy: null });
    await b.r('post', `/budgets/${shared}/wishes/${wishes[0]!.id}/vote`).expect(200); // снять голос
    const bought = (
      await a
        .r('patch', `/budgets/${shared}/wishes/${wishes[0]!.id}`, { status: 'bought' })
        .expect(200)
    ).body as WishDto[];
    expect(bought[0]).toMatchObject({ status: 'bought', votes: 0 });

    // Владелец не может уйти, пока он единственный владелец
    await a.r('delete', `/budgets/${shared}/members/${a.id}`).expect(400);
    // Участник может выйти сам; не-владелец не может убрать другого
    await b.r('delete', `/budgets/${shared}/members/${a.id}`).expect(403);
    await b.r('delete', `/budgets/${shared}/members/${b.id}`).expect(204);
    await b.r('get', `/budgets/${shared}/wishes`).expect(404);
  });

  it('просроченное приглашение — 410; общий бюджет без личного графика — 400', async () => {
    const a = await user('a@example.com');
    const b = await user('b@example.com');
    const shared = (await a.r('post', '/budgets', { name: 'Мы' })).body.id as string;
    const inv = (await a.r('post', `/budgets/${shared}/invites`, {})).body as InviteDto;
    await prisma.invite.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await b.r('post', `/invites/${inv.token}/accept`).expect(410);
    const fresh = await user('fresh@example.com', false);
    await fresh.r('post', '/budgets', { name: 'Мы' }).expect(400);
  });
});
