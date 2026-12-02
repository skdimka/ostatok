import { z } from 'zod';
import { kopecksSchema } from './budget.js';

export const createSharedBudgetSchema = z.object({ name: z.string().trim().min(1).max(60) });

export const roleSchema = z.enum(['editor', 'viewer']);
export const createInviteSchema = z.object({ role: roleSchema.default('editor') });
export const updateMemberSchema = z.object({ role: z.enum(['owner', 'editor', 'viewer']) });

export interface MemberDto {
  userId: string;
  name: string | null;
  email: string;
  role: 'owner' | 'editor' | 'viewer';
  isYou: boolean;
}

export interface InviteDto {
  /** Показываем один раз — на сервере только хэш. */
  token: string;
  role: 'editor' | 'viewer';
  expiresAt: string;
}

export interface InviteInfo {
  budgetName: string;
  invitedBy: string;
  role: 'owner' | 'editor' | 'viewer';
  expiresAt: string;
  valid: boolean;
}

// ─── Желания ───────────────────────────────────────────────────────────────

export const wishInputSchema = z.object({
  title: z.string().trim().min(1).max(80),
  price: kopecksSchema
    .refine((v) => v > 0)
    .nullable()
    .default(null),
  priority: z.number().int().min(1).max(3).default(2),
});
export const updateWishSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    price: kopecksSchema.refine((v) => v > 0).nullable(),
    priority: z.number().int().min(1).max(3),
    status: z.enum(['open', 'bought', 'dropped']),
  })
  .partial();
export type WishInput = z.input<typeof wishInputSchema>;
export type UpdateWishInput = z.infer<typeof updateWishSchema>;

export interface WishDto {
  id: string;
  title: string;
  price: number | null;
  priority: number;
  status: 'open' | 'bought' | 'dropped';
  votes: number;
  votedByMe: boolean;
  createdBy: string | null;
}
