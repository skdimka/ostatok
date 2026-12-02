import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MemberRole } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';

const RANK: Record<MemberRole, number> = { viewer: 0, editor: 1, owner: 2 };

@Injectable()
export class BudgetAccess {
  constructor(private readonly prisma: PrismaService) {}

  /** Не участник — 404 (не раскрываем, что бюджет существует); мало прав — 403. */
  async require(budgetId: string, userId: string, min: MemberRole = 'viewer'): Promise<MemberRole> {
    const m = await this.prisma.budgetMember.findUnique({
      where: { budgetId_userId: { budgetId, userId } },
    });
    if (!m) throw new NotFoundException('Бюджет не найден');
    if (RANK[m.role] < RANK[min]) throw new ForbiddenException('Недостаточно прав');
    return m.role;
  }
}
