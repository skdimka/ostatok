import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  addDays,
  addMonths,
  parseISODate,
  periodAt,
  periodsBetween,
  productionCalendar,
  toISODate,
  upcomingPeriods,
  type Period,
  type Schedule,
  type ScheduleVersion,
} from '@ostatok/core';
import type { OnboardingInput, ScheduleInput, ScheduleResponse } from '@ostatok/shared';
import { Clock, isTimeZone } from '../common/clock';
import { fromIso, toIso } from '../common/dates';
import type { PeriodScheduleVersion, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';

const CALENDAR = 'RU';
/** Только выходные, без праздников. */
const NO_CALENDAR = 'none';

function toCore(v: PeriodScheduleVersion): ScheduleVersion {
  let schedule: Schedule;
  if (v.kind === 'monthly') schedule = { kind: 'monthly', day: v.day1! };
  else if (v.kind === 'semiMonthly') schedule = { kind: 'semiMonthly', days: [v.day1!, v.day2!] };
  else schedule = { kind: 'calendarMonth' };
  return { schedule, shift: v.shift, effectiveFrom: toIso(v.effectiveFrom) };
}

function toInput(v: PeriodScheduleVersion): ScheduleInput {
  const holidays = v.calendar !== NO_CALENDAR;
  if (v.kind === 'monthly') return { kind: 'monthly', day1: v.day1!, shift: v.shift, holidays };
  if (v.kind === 'semiMonthly') {
    return { kind: 'semiMonthly', day1: v.day1!, day2: v.day2!, shift: v.shift, holidays };
  }
  return { kind: 'calendarMonth' };
}

function toRow(s: ScheduleInput) {
  return {
    kind: s.kind,
    day1: s.kind === 'calendarMonth' ? null : s.day1,
    day2: s.kind === 'semiMonthly' ? s.day2 : null,
    shift: s.kind === 'calendarMonth' ? ('none' as const) : s.shift,
    calendar: s.kind !== 'calendarMonth' && s.holidays === false ? NO_CALENDAR : CALENDAR,
  };
}

@Injectable()
export class ScheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async get(budgetId: string): Promise<ScheduleResponse> {
    const today = await this.today(budgetId);
    const rows = await this.versions(budgetId);
    // Справочник праздников — для превью на клиенте (учитывать или нет, решает schedule.holidays)
    const holidays = (
      await this.prisma.holiday.findMany({
        where: { calendar: CALENDAR },
        orderBy: { date: 'asc' },
      })
    ).map((h) => ({ date: toIso(h.date), isWorkday: h.isWorkday }));
    if (rows.length === 0) return { today, versions: [], current: null, upcoming: [], holidays };

    const versions = rows.map(toCore);
    const options = await this.periodOptions(budgetId);
    const upcoming = upcomingPeriods(versions, today, 4, options);
    return {
      today,
      versions: rows.map((r) => ({ effectiveFrom: toIso(r.effectiveFrom), schedule: toInput(r) })),
      current: upcoming[0] ?? null,
      upcoming,
      holidays,
    };
  }

  /** Новая версия графика. По умолчанию — со следующего периода, прошлые не меняются. */
  async update(budgetId: string, schedule: ScheduleInput, effectiveFrom?: string) {
    const rows = await this.versions(budgetId);
    let from = effectiveFrom;
    if (!from) {
      if (rows.length === 0) from = this.firstEffectiveFrom(await this.today(budgetId));
      else {
        const current = periodAt(
          rows.map(toCore),
          await this.today(budgetId),
          await this.periodOptions(budgetId),
        );
        from = toIso(new Date(Date.parse(current.end) + 86_400_000));
      }
    }
    await this.prisma.periodScheduleVersion.upsert({
      where: { budgetId_effectiveFrom: { budgetId, effectiveFrom: fromIso(from) } },
      create: { budgetId, effectiveFrom: fromIso(from), ...toRow(schedule) },
      update: toRow(schedule),
    });
    return this.get(budgetId);
  }

  /** Онбординг: график с запасом в прошлое (чтобы текущий период существовал) и стартовый баланс. */
  async onboard(budgetId: string, userId: string, input: OnboardingInput) {
    if (input.timezone) await this.setTimezone(budgetId, input.timezone);
    const today = await this.today(budgetId);
    await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.periodScheduleVersion.deleteMany({ where: { budgetId } });
      await tx.periodScheduleVersion.create({
        data: {
          budgetId,
          effectiveFrom: fromIso(this.firstEffectiveFrom(today)),
          ...toRow(input.schedule),
        },
      });
      const account = await tx.account.findFirst({
        where: { budgetId, archivedAt: null, includeInRemainder: true },
        orderBy: { id: 'asc' },
      });
      if (account) {
        await tx.account.update({
          where: { id: account.id },
          data: { initialBalance: BigInt(input.balance), initialDate: fromIso(today) },
        });
      }
      if (input.name) await tx.user.update({ where: { id: userId }, data: { name: input.name } });
    });
    return this.get(budgetId);
  }

  /**
   * Период по ключу (номинальной дате выплаты) или текущий, с соседями.
   * 404, если графика нет или такого периода не существует.
   */
  async resolve(budgetId: string, key: string | 'current') {
    const today = await this.today(budgetId);
    const rows = await this.versions(budgetId);
    if (rows.length === 0) throw new NotFoundException('Сначала настрой график выплат');
    const versions = rows.map(toCore);
    const options = await this.periodOptions(budgetId);
    const safe = (f: () => Period[]): Period[] => {
      try {
        return f();
      } catch {
        return [];
      }
    };

    const period =
      key === 'current'
        ? safe(() => [periodAt(versions, today, options)])[0]
        : safe(() => periodsBetween(versions, addDays(key, -70), addDays(key, 70), options)).find(
            (p) => p.key === key,
          );
    if (!period) throw new NotFoundException('Нет такого периода');

    const prev = safe(() => [periodAt(versions, addDays(period.start, -1), options)])[0];
    const next = safe(() => [periodAt(versions, addDays(period.end, 1), options)])[0];
    return {
      today,
      period,
      isCurrent: period.start <= today && today <= period.end,
      previousKey: prev?.key ?? null,
      nextKey: next?.key ?? null,
    };
  }

  /** Все периоды, пересекающиеся с [from, to]. */
  async periodsIn(budgetId: string, from: string, to: string): Promise<Period[]> {
    const rows = await this.versions(budgetId);
    if (rows.length === 0) return [];
    try {
      return periodsBetween(rows.map(toCore), from, to, await this.periodOptions(budgetId));
    } catch {
      return [];
    }
  }

  /** Периоды того же месяца (по номинальной дате), что и период с ключом key. */
  async monthKeys(budgetId: string, key: string): Promise<string[]> {
    const rows = await this.versions(budgetId);
    const month = key.slice(0, 7);
    const list = periodsBetween(
      rows.map(toCore),
      addDays(`${month}-01`, -45),
      addDays(`${month}-28`, 45),
      await this.periodOptions(budgetId),
    );
    return list.filter((p) => p.key.startsWith(month)).map((p) => p.key);
  }

  /** Сколько периодов пересекается с отрезком [from, to]; 0 — если to раньше from. */
  async countPeriods(budgetId: string, from: string, to: string): Promise<number> {
    if (to < from) return 0;
    const rows = await this.versions(budgetId);
    if (rows.length === 0) return 0;
    return periodsBetween(rows.map(toCore), from, to, await this.periodOptions(budgetId)).length;
  }

  /** Период, в который попадает дата. */
  async resolveDate(budgetId: string, date: string) {
    const rows = await this.versions(budgetId);
    if (rows.length === 0) throw new NotFoundException('Сначала настрой график выплат');
    try {
      return { period: periodAt(rows.map(toCore), date, await this.periodOptions(budgetId)) };
    } catch {
      throw new NotFoundException(`Нет периода для ${date}`);
    }
  }

  async setTimezone(budgetId: string, timezone: string) {
    if (!isTimeZone(timezone)) throw new BadRequestException('Неизвестный часовой пояс');
    await this.prisma.budget.update({ where: { id: budgetId }, data: { timezone } });
  }

  /** «Сегодня» в часовом поясе бюджета. */
  async today(budgetId: string): Promise<string> {
    const b = await this.prisma.budget.findUnique({
      where: { id: budgetId },
      select: { timezone: true },
    });
    return this.clock.today(b?.timezone);
  }

  /** Первое число позапрошлого месяца: текущий период точно начинается не раньше. */
  private firstEffectiveFrom(today: string): string {
    const { year, month } = parseISODate(today);
    const m = addMonths(year, month, -2);
    return toISODate(m.year, m.month, 1);
  }

  private versions(budgetId: string) {
    return this.prisma.periodScheduleVersion.findMany({
      where: { budgetId },
      orderBy: { effectiveFrom: 'asc' },
    });
  }

  /** Праздники берём по последней версии графика: «без праздников» — только выходные. */
  private async periodOptions(budgetId: string) {
    const last = await this.prisma.periodScheduleVersion.findFirst({
      where: { budgetId },
      orderBy: { effectiveFrom: 'desc' },
    });
    const useHolidays = last?.calendar !== NO_CALENDAR;
    const [holidays, overrides] = await Promise.all([
      useHolidays ? this.prisma.holiday.findMany({ where: { calendar: CALENDAR } }) : [],
      this.prisma.periodOverride.findMany({ where: { budgetId } }),
    ]);
    return {
      calendar: productionCalendar(
        holidays.filter((h) => !h.isWorkday).map((h) => toIso(h.date)),
        holidays.filter((h) => h.isWorkday).map((h) => toIso(h.date)),
      ),
      overrides: new Map(overrides.map((o) => [toIso(o.nominalDate), toIso(o.actualDate)])),
    };
  }
}
