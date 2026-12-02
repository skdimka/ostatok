/** Prisma отдаёт @db.Date как Date в полночь UTC. */
export const toIso = (d: Date): string => d.toISOString().slice(0, 10);
export const fromIso = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);
