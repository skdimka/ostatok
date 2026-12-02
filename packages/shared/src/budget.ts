import { z } from 'zod';

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');
const payDay = z.number().int().min(1).max(31);
export const paydayShiftSchema = z.enum(['before', 'after', 'none']);

export const scheduleInputSchema = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('monthly'),
      day1: payDay,
      shift: paydayShiftSchema.default('before'),
      /** Учитывать праздники (производственный календарь), а не только выходные. */
      holidays: z.boolean().default(true),
    }),
    z.object({
      kind: z.literal('semiMonthly'),
      day1: payDay,
      day2: payDay,
      shift: paydayShiftSchema.default('before'),
      holidays: z.boolean().default(true),
    }),
    z.object({ kind: z.literal('calendarMonth') }),
  ])
  .refine((s) => s.kind !== 'semiMonthly' || s.day1 !== s.day2, {
    message: 'Два дня выплаты не могут совпадать',
    path: ['day2'],
  });
export type ScheduleInput = z.input<typeof scheduleInputSchema>;

export const updateScheduleSchema = z.object({
  schedule: scheduleInputSchema,
  /** С какой номинальной даты действует. По умолчанию — со следующего периода. */
  effectiveFrom: isoDateSchema.optional(),
});
export type UpdateScheduleInput = z.input<typeof updateScheduleSchema>;

/** Деньги — целые копейки. */
export const kopecksSchema = z.number().int().refine(Number.isSafeInteger, 'Слишком большая сумма');

/** IANA-пояс; сервер дополнительно проверяет, что он существует. */
export const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/);

export const onboardingSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  timezone: timeZoneSchema.optional(),
  schedule: scheduleInputSchema,
  balance: kopecksSchema,
});
export type OnboardingInput = z.input<typeof onboardingSchema>;

export interface PeriodDto {
  key: string;
  start: string;
  end: string;
  days: number;
  shifted: boolean;
}

export interface ScheduleResponse {
  today: string;
  versions: { effectiveFrom: string; schedule: ScheduleInput }[];
  current: PeriodDto | null;
  upcoming: PeriodDto[];
  /** Производственный календарь — для превью графика на клиенте. */
  holidays: { date: string; isWorkday: boolean }[];
}

export const currencySchema = z.enum(['RUB', 'KZT', 'USD', 'EUR']);
export type Currency = z.infer<typeof currencySchema>;

export const updateBudgetSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    timezone: timeZoneSchema,
    /** Валюта бюджета — только отображение, курсы не пересчитываем. */
    currency: currencySchema,
  })
  .partial();
export type UpdateBudgetInput = z.infer<typeof updateBudgetSchema>;
