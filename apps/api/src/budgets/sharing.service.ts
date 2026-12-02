import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { InviteDto, InviteInfo, MemberDto, WishDto } from '@ostatok/shared';
import { hashToken, newRefreshToken } from '../auth/tokens';
import { fromIso } from '../common/dates';
import { toNumber } from '../common/money';
import type { MemberRole, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { createDefaultBudget } from './default-budget';
import { ScheduleService } from './schedule.service';

const INVITE_DAYS = 7;

@Injectable()
export class SharingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
  ) {}

  /** Общий бюджет: график и часовой пояс — как в личном бюджете создателя. */
  async createShared(userId: string, name: string): Promise<string> {
    const personal = await this.prisma.budget.findFirst({
      where: { kind: 'personal', members: { some: { userId, role: 'owner' } } },
      include: { scheduleVersions: true },
    });
    if (!personal?.scheduleVersions.length)
      throw new BadRequestException('Сначала настрой свой личный бюджет');
    const today = await this.schedule.today(personal.id);
    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const id = await createDefaultBudget(tx, userId, fromIso(today), {
        kind: 'shared',
        name,
        timezone: personal.timezone,
      });
      await tx.periodScheduleVersion.createMany({
        data: personal.scheduleVersions.map((v) => ({
          budgetId: id,
          kind: v.kind,
          day1: v.day1,
          day2: v.day2,
          shift: v.shift,
          calendar: v.calendar,
          effectiveFrom: v.effectiveFrom,
        })),
      });
      return id;
    });
  }

  async members(budgetId: string, me: string): Promise<MemberDto[]> {
    const rows = await this.prisma.budgetMember.findMany({
      where: { budgetId },
      include: { user: true },
      orderBy: { joinedAt: 'asc' },
    });
    return rows.map((m) => ({
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      role: m.role,
      isYou: m.userId === me,
    }));
  }

  async invite(budgetId: string, userId: string, role: MemberRole): Promise<InviteDto> {
    const budget = await this.prisma.budget.findUniqueOrThrow({ where: { id: budgetId } });
    if (budget.kind !== 'shared')
      throw new BadRequestException('Приглашать можно только в общий бюджет');
    const token = newRefreshToken();
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
    await this.prisma.invite.create({
      data: { budgetId, tokenHash: hashToken(token), role, createdById: userId, expiresAt },
    });
    return {
      token,
      role: role === 'viewer' ? 'viewer' : 'editor',
      expiresAt: expiresAt.toISOString(),
    };
  }

  async inviteInfo(token: string): Promise<InviteInfo> {
    const inv = await this.findInvite(token);
    const by = await this.prisma.user.findUnique({ where: { id: inv.createdById } });
    return {
      budgetName: inv.budget.name,
      invitedBy: by?.name ?? 'Участник',
      role: inv.role,
      expiresAt: inv.expiresAt.toISOString(),
      valid: !inv.acceptedAt && inv.expiresAt > new Date(),
    };
  }

  /** Принять приглашение. Уже участник — ничего не меняем. Ссылка одноразовая. */
  async accept(token: string, userId: string): Promise<{ budgetId: string }> {
    const inv = await this.findInvite(token);
    const member = await this.prisma.budgetMember.findUnique({
      where: { budgetId_userId: { budgetId: inv.budgetId, userId } },
    });
    if (member) return { budgetId: inv.budgetId };
    if (inv.acceptedAt) throw new GoneException('Приглашение уже использовано');
    if (inv.expiresAt <= new Date()) throw new GoneException('Срок приглашения истёк');
    await this.prisma.$transaction([
      this.prisma.invite.update({
        where: { id: inv.id },
        data: { acceptedAt: new Date(), acceptedById: userId },
      }),
      this.prisma.budgetMember.create({
        data: { budgetId: inv.budgetId, userId, role: inv.role },
      }),
    ]);
    return { budgetId: inv.budgetId };
  }

  async setRole(budgetId: string, userId: string, role: MemberRole) {
    await this.ensureOwnerRemains(budgetId, userId, role);
    await this.prisma.budgetMember.update({
      where: { budgetId_userId: { budgetId, userId } },
      data: { role },
    });
  }

  /** Убрать участника (владелец) или выйти самому. Последний владелец выйти не может. */
  async remove(budgetId: string, actorId: string, actorRole: MemberRole, userId: string) {
    if (actorId !== userId && actorRole !== 'owner')
      throw new ForbiddenException('Недостаточно прав');
    const budget = await this.prisma.budget.findUniqueOrThrow({ where: { id: budgetId } });
    if (budget.kind === 'personal') throw new BadRequestException('Из личного бюджета не выйти');
    await this.ensureOwnerRemains(budgetId, userId, null);
    const { count } = await this.prisma.budgetMember.deleteMany({ where: { budgetId, userId } });
    if (!count) throw new NotFoundException('Участник не найден');
  }

  private async ensureOwnerRemains(budgetId: string, userId: string, newRole: MemberRole | null) {
    if (newRole === 'owner') return;
    const owners = await this.prisma.budgetMember.findMany({ where: { budgetId, role: 'owner' } });
    if (owners.length === 1 && owners[0]!.userId === userId)
      throw new BadRequestException('Сначала назначь другого владельца');
  }

  private async findInvite(token: string) {
    const inv = await this.prisma.invite.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { budget: true },
    });
    if (!inv) throw new NotFoundException('Приглашение не найдено');
    return inv;
  }

  // ─── Желания ─────────────────────────────────────────────────────────────

  async wishes(budgetId: string, me: string): Promise<WishDto[]> {
    const rows = await this.prisma.wish.findMany({
      where: { budgetId },
      include: { votes: true },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
    const authors = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((w) => w.createdById))] } },
      select: { id: true, name: true },
    });
    const name = new Map(authors.map((a) => [a.id, a.name]));
    return rows
      .map((w) => ({
        id: w.id,
        title: w.title,
        price: w.price === null ? null : toNumber(w.price),
        priority: w.priority,
        status: w.status,
        votes: w.votes.length,
        votedByMe: w.votes.some((v) => v.userId === me),
        createdBy: name.get(w.createdById) ?? null,
      }))
      .sort(
        (a, b) =>
          Number(a.status !== 'open') - Number(b.status !== 'open') ||
          a.priority - b.priority ||
          b.votes - a.votes,
      );
  }

  async findWish(budgetId: string, id: string) {
    const w = await this.prisma.wish.findUnique({ where: { id } });
    if (!w || w.budgetId !== budgetId) throw new NotFoundException('Желание не найдено');
    return w;
  }

  /** Голос: повторное нажатие снимает. */
  async vote(budgetId: string, wishId: string, userId: string) {
    await this.findWish(budgetId, wishId);
    const key = { wishId_userId: { wishId, userId } };
    const existing = await this.prisma.wishVote.findUnique({ where: key });
    if (existing) await this.prisma.wishVote.delete({ where: key });
    else await this.prisma.wishVote.create({ data: { wishId, userId } });
  }
}
