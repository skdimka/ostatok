import { z } from 'zod';

export const sheetSyncInputSchema = z.object({
  url: z.string().trim().url().max(300).nullable(),
  enabled: z.boolean(),
});
export type SheetSyncInput = z.infer<typeof sheetSyncInputSchema>;

export interface SheetSyncStatus {
  url: string | null;
  enabled: boolean;
  lastOkAt: string | null;
  lastError: string | null;
  /** Изменений в очереди на отправку. */
  pending: number;
  /** Код Apps Script с секретом этого бюджета. */
  script: string;
}
