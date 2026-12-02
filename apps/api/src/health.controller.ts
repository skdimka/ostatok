import { Controller, Get } from '@nestjs/common';
import { periodAt, type ScheduleVersion } from '@ostatok/core';
import { Public } from './auth/public.decorator';
import { PrismaService } from './prisma.service';

// Временный график для проверки связки api ↔ core; заменится данными бюджета из БД.
const demoSchedule: ScheduleVersion[] = [
  {
    schedule: { kind: 'semiMonthly', days: [10, 25] },
    shift: 'before',
    effectiveFrom: '2026-01-01',
  },
];

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    const today = new Date().toISOString().slice(0, 10);
    let db: 'ok' | 'down' = 'ok';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      db = 'down';
    }
    return {
      status: db === 'ok' ? 'ok' : 'degraded',
      db,
      today,
      period: periodAt(demoSchedule, today),
    };
  }
}
