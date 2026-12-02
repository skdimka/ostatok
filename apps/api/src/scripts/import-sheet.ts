/**
 * Разовый перенос таблицы «Бюджет» (.xlsx) в аккаунт. Только для владельца сервера:
 * у обычных пользователей такой таблицы нет, им — выписки банков.
 *
 *   npm run import:sheet -w @ostatok/api -- --email me@example.com budget.xlsx         # превью
 *   npm run import:sheet -w @ostatok/api -- --email me@example.com budget.xlsx --yes   # применить
 */
import '../env';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { importDocSchema } from '@ostatok/shared';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ImportModule } from '../import/import.module';
import { ImportService } from '../import/import.service';
import { PrismaService } from '../prisma.service';

const rub = (k: number) => (k / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';

async function main() {
  const { values, positionals } = parseArgs({
    options: { email: { type: 'string' }, yes: { type: 'boolean', default: false } },
    allowPositionals: true,
  });
  const file = positionals[0];
  if (!values.email || !file) {
    console.error('Использование: import:sheet --email <почта> <файл.xlsx> [--yes]');
    process.exit(2);
  }

  const app = await NestFactory.createApplicationContext(ImportModule, { logger: ['error'] });
  try {
    const prisma = app.get(PrismaService);
    const imports = app.get(ImportService);
    const user = await prisma.user.findUnique({
      where: { email: values.email.toLowerCase() },
      include: { memberships: { include: { budget: true } } },
    });
    const budget = user?.memberships.find(
      (m) => m.role === 'owner' && m.budget.kind === 'personal',
    )?.budget;
    if (!user || !budget) throw new Error(`Нет пользователя с личным бюджетом: ${values.email}`);

    const { doc, stats, warnings } = await imports.preview(readFileSync(file));
    console.log(`Бюджет: ${budget.name} (${user.email})`);
    console.log(`Период данных: ${stats.from ?? '—'} … ${stats.to ?? '—'}`);
    console.log(`Расходы: ${stats.expenses} на ${rub(stats.expensesSum)}`);
    console.log(`Доходы:  ${stats.incomes} на ${rub(stats.incomesSum)}`);
    console.log(
      `Планы периодов: ${stats.plans}; категорий ${stats.categories}, статей ${stats.articles}`,
    );
    for (const w of warnings) console.log(`⚠ ${w}`);

    if (!values.yes) {
      console.log('\nЭто превью. Чтобы заменить данные бюджета, добавьте --yes');
      return;
    }
    const result = await imports.apply(budget.id, user.id, importDocSchema.parse(doc));
    console.log(
      `\nГотово: операций ${result.transactions}, планов ${result.plans}, категорий ${result.categories}`,
    );
  } finally {
    await app.close();
  }
}

main().catch((e: unknown) => {
  new Logger('import:sheet').error(e instanceof Error ? e.message : e);
  process.exit(1);
});
