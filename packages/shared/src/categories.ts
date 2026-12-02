import { z } from 'zod';

const name = z.string().trim().min(1).max(60);
const icon = z.string().max(8).nullable();

export const createCategorySchema = z.object({
  name,
  icon: icon.default(null),
  carryOver: z.boolean().default(false),
});
export type CreateCategoryInput = z.input<typeof createCategorySchema>;

export const updateCategorySchema = z
  .object({ name, icon, carryOver: z.boolean(), archived: z.boolean() })
  .partial();
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

/** Новый порядок оплаты: все активные категории по порядку. */
export const reorderSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

export const articleInputSchema = z.object({ name });
export const updateArticleSchema = z.object({ name, archived: z.boolean() }).partial();
export type UpdateArticleInput = z.infer<typeof updateArticleSchema>;

export const incomeTypeInputSchema = z.object({ name, guaranteed: z.boolean().default(false) });
export const updateIncomeTypeSchema = z
  .object({ name, guaranteed: z.boolean(), earning: z.boolean(), archived: z.boolean() })
  .partial();
export type UpdateIncomeTypeInput = z.infer<typeof updateIncomeTypeSchema>;

/** Редактор: все категории и типы доходов, включая архивные. */
export interface CategoriesResponse {
  categories: {
    id: string;
    name: string;
    icon: string | null;
    payOrder: number;
    carryOver: boolean;
    archived: boolean;
    articles: { id: string; name: string; archived: boolean }[];
  }[];
  incomeTypes: {
    id: string;
    name: string;
    guaranteed: boolean;
    earning: boolean;
    archived: boolean;
  }[];
}

// ─── Правила автокатегорий ─────────────────────────────────────────────────

export const ruleInputSchema = z.object({
  /** Слово или часть: «ярче», «яндекс про». */
  pattern: z
    .string()
    .trim()
    .min(2, 'Хотя бы 2 буквы')
    .max(60)
    .transform((s) => s.toLowerCase()),
  categoryId: z.uuid(),
  articleId: z.uuid().nullable().default(null),
});
export type RuleInput = z.input<typeof ruleInputSchema>;
export type RuleData = z.output<typeof ruleInputSchema>;

export interface RuleDto {
  id: string;
  pattern: string;
  categoryId: string;
  articleId: string | null;
}
