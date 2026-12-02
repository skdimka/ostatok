import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  AccountDto,
  CatalogResponse,
  StatementPreview,
  UnsortedResponse,
} from '@ostatok/shared';
import type { PrismaService } from '../src/prisma.service';
import { makePdf } from '../src/import/pdf-statement.test';
import { createTestApp, resetDb } from './app';

let app: INestApplication;
let prisma: PrismaService;

const CSV = [
  '"Дата операции";"Номер карты";"Статус";"Сумма операции";"Описание"',
  '"30.11.2026 14:05:00";"*1111";"OK";"-280,00";"Ярче"',
  '"29.11.2026 10:00:00";"*1111";"OK";"-1290,00";"OZON"',
  '"28.11.2026 09:00:00";"*1111";"OK";"-500,00";"Самокат"',
  '"27.11.2026 09:00:00";"*1111";"OK";"930,00";"Яндекс Про"',
].join('\n');

async function setup() {
  const reg = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email: 'a@example.com', password: 'secret-password' });
  const at = (reg.headers['set-cookie'] as unknown as string[])
    .find((c) => c.startsWith('ostatok_at='))!
    .split(';')[0]!;
  const base = `/api/budgets/${reg.body.budgets[0].id as string}`;
  const agent = () => request(app.getHttpServer());
  await agent()
    .post(`${base}/onboarding`)
    .set('Cookie', at)
    .send({ schedule: { kind: 'semiMonthly', day1: 10, day2: 25, shift: 'before' }, balance: 0 })
    .expect(201);
  const catalog = (await agent().get(`${base}/catalog`).set('Cookie', at)).body as CatalogResponse;
  const card = ((await agent().get(`${base}/accounts`).set('Cookie', at)).body as AccountDto[])[0]!;
  const cat = (n: string) => catalog.categories.find((c) => c.name === n)!;
  const inc = (n: string) => catalog.incomeTypes.find((t) => t.name === n)!;
  return { at, base, agent, card, cat, inc };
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

describe('выписки', () => {
  it('превью: уже записанное, по правилам, неизвестное; применение и «запомнить»', async () => {
    const { at, base, agent, card, cat, inc } = await setup();
    // Ярче уже записан вручную (днём позже — в пределах допуска)
    await agent()
      .put(`${base}/transactions/${randomUUID()}`)
      .set('Cookie', at)
      .send({ date: '2026-11-30', amount: -28_000, categoryId: cat('Еда').id })
      .expect(201);
    await agent()
      .put(`${base}/rules`)
      .set('Cookie', at)
      .send({ pattern: 'самокат', categoryId: cat('Еда').id })
      .expect(200);

    const res = await agent()
      .post(`${base}/statements/preview`)
      .set('Cookie', at)
      .field('accountId', card.id)
      .attach('files', Buffer.from(CSV), 'tbank_1111.csv')
      .expect(201);
    const p = res.body as StatementPreview;
    expect(p.lastEntryDate).toBe('2026-11-30'); // последний заполненный день
    expect(p.files).toEqual([
      {
        name: 'tbank_1111.csv',
        format: 'tbank',
        lines: 4,
        skipped: 0,
        contract: null,
        accountId: card.id,
        recognized: false,
      },
    ]);
    expect(p.lines.map((l) => [l.description, l.status])).toEqual([
      ['Ярче', 'exists'],
      ['OZON', 'unknown'],
      ['Самокат', 'rule'],
      ['Яндекс Про', 'unknown'],
    ]);

    const care = cat('Уход и покупки');
    const ok = await agent()
      .post(`${base}/statements/apply`)
      .set('Cookie', at)
      .send({
        lines: [
          {
            date: '2026-11-29',
            amount: -129_000,
            accountId: card.id,
            comment: 'OZON',
            categoryId: care.id,
            remember: true,
          },
          {
            date: '2026-11-28',
            amount: -50_000,
            accountId: card.id,
            comment: 'Самокат',
            categoryId: cat('Еда').id,
          },
          {
            date: '2026-11-27',
            amount: 93_000,
            accountId: card.id,
            comment: 'Яндекс Про',
            incomeTypeId: inc('Подработка').id,
          },
        ],
      })
      .expect(201);
    expect(ok.body).toEqual({ added: 3, transfers: 0, later: 0, rules: 1 });
    expect(await prisma.transaction.count({ where: { source: 'statement' } })).toBe(3);
    const rules = (await agent().get(`${base}/rules`).set('Cookie', at)).body;
    expect(rules.map((r: { pattern: string }) => r.pattern).sort()).toEqual(['ozon', 'самокат']);
  });

  it('PDF-выписка разбирается в операции', async () => {
    const { at, base, agent, card } = await setup();
    const pdf = makePdf([
      'Statement',
      '30.11.2026 14:05 -280.00 RUB Yarche',
      '28.11.2026 09:00 +45 000.00 RUB Salary',
    ]);
    const res = await agent()
      .post(`${base}/statements/preview`)
      .set('Cookie', at)
      .field('accountId', card.id)
      .attach('files', pdf, 'statement.pdf')
      .expect(201);
    const p = res.body as StatementPreview;
    expect(p.files).toEqual([
      {
        name: 'statement.pdf',
        format: 'pdf',
        lines: 2,
        skipped: 0,
        contract: null,
        accountId: card.id,
        recognized: false,
      },
    ]);
    expect(p.lines.map((l) => [l.date, l.amount, l.description])).toEqual([
      ['2026-11-30', -28_000, 'Yarche'],
      ['2026-11-28', 4_500_000, 'Salary'],
    ]);
  });

  it('PDF без операций и мусор — понятные ошибки; строка без категории — 400', async () => {
    const { at, base, agent, card } = await setup();
    const pdf = await agent()
      .post(`${base}/statements/preview`)
      .set('Cookie', at)
      .field('accountId', card.id)
      .attach('files', makePdf(['Spravka', 'Nothing here']), 'spravka.pdf')
      .expect(400);
    expect(pdf.body.message).toContain('не нашёл операций');
    await agent()
      .post(`${base}/statements/preview`)
      .set('Cookie', at)
      .field('accountId', card.id)
      .attach('files', Buffer.from('a;b\n1;2'), 'x.csv')
      .expect(400);
    await agent()
      .post(`${base}/statements/apply`)
      .set('Cookie', at)
      .send({ lines: [{ date: '2026-11-29', amount: -100, accountId: card.id }] })
      .expect(400);
  });
});

describe('несколько выписок: переводы между своими счетами', () => {
  it('договор → свой счёт: перевод, вторая половина не дублируется, договор запоминается', async () => {
    const { at, base, agent, card } = await setup();
    const savings = (
      await agent()
        .post(`${base}/accounts`)
        .set('Cookie', at)
        .send({ name: 'Накопительный', type: 'savings', balance: 0 })
    ).body as AccountDto;
    const cardCsv = [
      'Дата,Сумма,Описание',
      '2026-11-30,-5000.00,Внутренний перевод на договор 4000000002',
      '2026-11-28,-250.00,Оплата в YARCHE Tomsk RUS',
      '2026-11-27,-310.50,Оплата в YARCHE Tomsk RUS',
    ].join('\n');
    const savingsCsv = ['Дата,Сумма,Описание', '2026-11-30,5000.00,Пополнение с карты'].join('\n');
    const preview = (refs?: object) =>
      agent()
        .post(`${base}/statements/preview`)
        .set('Cookie', at)
        .field('accountId', card.id)
        .field('fileAccounts', JSON.stringify([card.id, savings.id]))
        .field('refs', JSON.stringify(refs ?? {}))
        .attach('files', Buffer.from(cardCsv), 'card.csv')
        .attach('files', Buffer.from(savingsCsv), 'savings.csv')
        .expect(201);

    // Без ответа — неизвестный договор, магазины — одна группа
    const first = (await preview()).body as StatementPreview;
    expect(first.lines.map((l) => [l.status, l.group])).toEqual([
      ['unknown', 'договор 4000000002'],
      ['unknown', 'оплата в yarche'],
      ['unknown', 'оплата в yarche'],
      ['unknown', 'пополнение с карты'],
    ]);

    // Ответ «договор 4000000002 — накопительный»: перевод, плюс в выписке накопительного — его половина
    const second = (await preview({ '4000000002': savings.id })).body as StatementPreview;
    expect(second.lines.map((l) => l.status)).toEqual(['transfer', 'unknown', 'unknown', 'exists']);
    expect(second.lines[0]!.transferAccountId).toBe(savings.id);

    const food = (
      (await agent().get(`${base}/catalog`).set('Cookie', at)).body as {
        categories: { id: string; name: string }[];
      }
    ).categories.find((c) => c.name === 'Еда')!;
    const res = await agent()
      .post(`${base}/statements/apply`)
      .set('Cookie', at)
      .send({
        lines: [
          {
            date: '2026-11-30',
            amount: -500_000,
            accountId: card.id,
            transferAccountId: savings.id,
            comment: 'Внутренний перевод',
          },
          {
            date: '2026-11-28',
            amount: -25_000,
            accountId: card.id,
            categoryId: food.id,
            comment: 'Оплата в YARCHE Tomsk RUS',
            remember: true,
          },
          {
            date: '2026-11-27',
            amount: -31_050,
            accountId: card.id,
            categoryId: food.id,
            comment: 'Оплата в YARCHE Tomsk RUS',
            remember: true,
          },
        ],
        bankRefs: [{ accountId: savings.id, ref: '4000000002' }],
      })
      .expect(201);
    expect(res.body).toEqual({ added: 2, transfers: 1, later: 0, rules: 1 });

    const accounts = (await agent().get(`${base}/accounts`).set('Cookie', at)).body as AccountDto[];
    expect(accounts.find((a) => a.id === savings.id)!.balance).toBe(500_000);

    // В следующий раз договор узнаётся сам, всё уже записано
    const again = (await preview()).body as StatementPreview;
    expect(again.lines.map((l) => l.status)).toEqual(['exists', 'exists', 'exists', 'exists']);
  });
});

describe('разберу позже', () => {
  it('без ответа — в «Не разобрано»; потом группой в категорию и в перевод', async () => {
    const { at, base, agent, card, cat } = await setup();
    const savings = (
      await agent()
        .post(`${base}/accounts`)
        .set('Cookie', at)
        .send({ name: 'Накопительный', type: 'savings', balance: 0 })
    ).body as AccountDto;
    const line = (date: string, amount: number, comment: string) => ({
      date,
      amount,
      accountId: card.id,
      comment,
      unsorted: true,
    });
    const res = await agent()
      .post(`${base}/statements/apply`)
      .set('Cookie', at)
      .send({
        lines: [
          line('2026-11-30', -14_904, 'Оплата в YARCHE Tomsk RUS'),
          line('2026-11-30', -68_797, 'Оплата в YARCHE Zonalnaya Sta RUS'),
          line('2026-11-30', -20_000, 'Внутренний перевод на договор 4000000001'),
          line('2026-11-30', 200_000, 'Перевод себе'),
        ],
      })
      .expect(201);
    expect(res.body).toEqual({ added: 0, transfers: 0, later: 4, rules: 0 });

    // Деньги уже верные, «Не разобрано» в формы не попадает
    const s = (await agent().get(`${base}/periods/current/summary`).set('Cookie', at)).body;
    expect(s.totals.money).toBe(-14_904 - 68_797 - 20_000 + 200_000);
    const catalog = (await agent().get(`${base}/catalog`).set('Cookie', at))
      .body as CatalogResponse;
    expect(catalog.categories.some((c) => c.name === 'Не разобрано')).toBe(false);

    const u = (await agent().get(`${base}/unsorted`).set('Cookie', at).expect(200))
      .body as UnsortedResponse;
    expect(u.count).toBe(4);
    const group = (t: string) => u.groups.find((g) => g.title.startsWith(t))!;
    expect(u.groups).toHaveLength(3);
    expect([group('Оплата в YARCHE').count, group('Оплата в YARCHE').looksTransfer]).toEqual([
      2,
      false,
    ]);
    expect(group('Внутренний перевод').looksTransfer).toBe(true);
    expect(group('Перевод себе').looksTransfer).toBe(true);

    // Ярче — в «Еду» и запомнить
    await agent()
      .post(`${base}/unsorted/resolve`)
      .set('Cookie', at)
      .send({
        txIds: group('Оплата в YARCHE').txIds,
        action: { kind: 'category', categoryId: cat('Еда').id, remember: true },
      })
      .expect(200);
    // Договор — мой накопительный: перевод, договор запоминается
    await agent()
      .post(`${base}/unsorted/resolve`)
      .set('Cookie', at)
      .send({
        txIds: group('Внутренний перевод').txIds,
        action: { kind: 'account', accountId: savings.id },
      })
      .expect(200);
    // Доход в «Расход» — нельзя
    await agent()
      .post(`${base}/unsorted/resolve`)
      .set('Cookie', at)
      .send({
        txIds: group('Перевод себе').txIds,
        action: { kind: 'category', categoryId: cat('Еда').id },
      })
      .expect(400);

    const after = (await agent().get(`${base}/unsorted`).set('Cookie', at))
      .body as UnsortedResponse;
    expect(after.count).toBe(1);
    const accounts = (await agent().get(`${base}/accounts`).set('Cookie', at)).body as AccountDto[];
    expect(accounts.find((a) => a.id === savings.id)!.balance).toBe(20_000);
    const rules = (await agent().get(`${base}/rules`).set('Cookie', at)).body;
    expect(rules.map((r: { pattern: string }) => r.pattern)).toContain('yarche');
    expect(await prisma.account.findUnique({ where: { id: savings.id } })).toMatchObject({
      bankRef: '4000000001',
    });
  });
});
