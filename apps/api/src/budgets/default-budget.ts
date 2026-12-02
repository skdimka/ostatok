import type { Prisma } from '../generated/prisma/client';

/** Стартовый набор для нового пользователя. Порядок = порядок оплаты. */
const CATEGORIES: { name: string; icon: string; carryOver?: boolean; articles?: string[] }[] = [
  {
    name: 'Жильё',
    icon: '🏠',
    carryOver: true,
    articles: ['Аренда / ипотека', 'Коммунальные', 'Интернет'],
  },
  { name: 'Кредиты и рассрочки', icon: '💳', carryOver: true },
  {
    name: 'Связь и подписки',
    icon: '📱',
    carryOver: true,
    articles: ['Мобильная связь', 'Подписки'],
  },
  { name: 'Еда', icon: '🛒', articles: ['Продукты', 'Кафе и доставка'] },
  {
    name: 'Транспорт',
    icon: '🚗',
    articles: ['Топливо', 'Общественный транспорт', 'Такси', 'Обслуживание'],
  },
  { name: 'Здоровье и спорт', icon: '💊', articles: ['Аптека', 'Врачи', 'Спорт'] },
  { name: 'Уход и покупки', icon: '🛍', articles: ['Одежда', 'Красота', 'Для дома'] },
  { name: 'Досуг', icon: '🎉', articles: ['Развлечения', 'Поездки'] },
  { name: 'Подарки', icon: '🎁' },
  { name: 'Накопления', icon: '🐷' },
  { name: 'Прочее', icon: '📦' },
];

const INCOME_TYPES: { name: string; guaranteed: boolean }[] = [
  { name: 'Зарплата', guaranteed: true },
  { name: 'Премия', guaranteed: true },
  { name: 'Подработка', guaranteed: false },
  { name: 'Кэшбэк и проценты', guaranteed: false },
  { name: 'Другое', guaranteed: false },
];

/** Общий бюджет на двоих: только то, что тратится и копится вместе. */
const SHARED_CATEGORIES: typeof CATEGORIES = [
  { name: 'Жильё', icon: '🏠', carryOver: true, articles: ['Аренда / ипотека', 'Коммунальные'] },
  { name: 'Еда', icon: '🛒', articles: ['Продукты', 'Кафе и доставка'] },
  { name: 'Покупки для дома', icon: '🛋' },
  { name: 'Досуг вдвоём', icon: '🎉', articles: ['Свидания', 'Поездки'] },
  { name: 'Подарки', icon: '🎁' },
  { name: 'Накопления', icon: '🐷' },
  { name: 'Прочее', icon: '📦' },
];

/**
 * Новый бюджет со счётом, категориями и типами доходов.
 * Личный — график задаётся в онбординге; общий — график копируется из личного.
 */
export async function createDefaultBudget(
  tx: Prisma.TransactionClient,
  userId: string,
  today: Date,
  opts: { kind?: 'personal' | 'shared'; name?: string; timezone?: string } = {},
): Promise<string> {
  const shared = opts.kind === 'shared';
  const budget = await tx.budget.create({
    data: {
      name: opts.name ?? (shared ? 'Общий' : 'Личный'),
      kind: opts.kind ?? 'personal',
      ...(opts.timezone ? { timezone: opts.timezone } : {}),
      members: { create: { userId, role: 'owner' } },
      accounts: {
        create: {
          name: shared ? 'Общий счёт' : 'Карта',
          type: 'card',
          initialBalance: 0n,
          initialDate: today,
        },
      },
      incomeTypes: {
        createMany: {
          data: shared
            ? [
                { name: 'Взносы', guaranteed: true },
                { name: 'Другое', guaranteed: false },
              ]
            : INCOME_TYPES,
        },
      },
    },
  });
  for (const [i, c] of (shared ? SHARED_CATEGORIES : CATEGORIES).entries()) {
    await tx.category.create({
      data: {
        budgetId: budget.id,
        name: c.name,
        icon: c.icon,
        payOrder: i + 1,
        carryOver: c.carryOver ?? false,
        articles: { createMany: { data: (c.articles ?? []).map((name) => ({ name })) } },
      },
    });
  }
  return budget.id;
}
