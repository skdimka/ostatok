import { z } from 'zod';

export const emailSchema = z.email('Некорректный email').trim().toLowerCase().max(254);

export const passwordSchema = z
  .string()
  .min(8, 'Пароль — минимум 8 символов')
  .max(128, 'Пароль — максимум 128 символов');

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().min(1).max(60).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export interface MeResponse {
  user: { id: string; email: string; name: string | null };
  budgets: {
    id: string;
    name: string;
    kind: 'personal' | 'shared';
    role: 'owner' | 'editor' | 'viewer';
    /** Онбординг пройден: у бюджета есть график выплат. */
    onboarded: boolean;
    /** IANA, например «Asia/Tomsk». */
    timezone: string;
    currency: string;
  }[];
}

export const updateMeSchema = z.object({ name: z.string().trim().min(1).max(60) });
export type UpdateMeInput = z.infer<typeof updateMeSchema>;

/** Удаление аккаунта — с паролем, чтобы не удалить случайно или с чужого телефона. */
export const deleteMeSchema = z.object({ password: z.string().min(1).max(128) });
export type DeleteMeInput = z.infer<typeof deleteMeSchema>;

export const changePasswordSchema = z
  .object({ current: z.string().min(1).max(128), next: passwordSchema })
  .refine((p) => p.current !== p.next, {
    message: 'Новый пароль совпадает со старым',
    path: ['next'],
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
