import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { LoginInput, MeResponse, RegisterInput } from '@ostatok/shared';
import { createDefaultBudget } from '../budgets/default-budget';
import { config } from '../config';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { dummyHash, hashPassword, verifyPassword } from './password';
import { hashToken, newRefreshToken, REUSE_GRACE_MS } from './tokens';

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

const todayUtc = () => new Date(new Date().toISOString().slice(0, 10));

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async register(input: RegisterInput, userAgent?: string) {
    const exists = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (exists) throw new ConflictException('Этот email уже зарегистрирован');

    const passwordHash = await hashPassword(input.password);
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { email: input.email, name: input.name ?? null, passwordHash },
      });
      await createDefaultBudget(tx, created.id, todayUtc());
      return created;
    });
    return { userId: user.id, tokens: await this.issue(user.id, userAgent) };
  }

  async login(input: LoginInput, userAgent?: string) {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    const ok = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash()));
    if (!user || !user.passwordHash || !ok) {
      throw new UnauthorizedException('Неверный email или пароль');
    }
    return { userId: user.id, tokens: await this.issue(user.id, userAgent) };
  }

  /**
   * Ротация: старый refresh-токен гасится, выдаётся новый.
   * Повтор погашенного токена позже REUSE_GRACE_MS — признак кражи: гасим все сессии пользователя.
   */
  async refresh(rawToken: string | undefined, userAgent?: string): Promise<IssuedTokens> {
    if (!rawToken) throw new UnauthorizedException();
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: hashToken(rawToken) },
    });
    if (!session) throw new UnauthorizedException();

    if (session.revokedAt) {
      if (Date.now() - session.revokedAt.getTime() > REUSE_GRACE_MS) {
        await this.revokeAll(session.userId);
      }
      throw new UnauthorizedException();
    }
    if (session.expiresAt < new Date()) throw new UnauthorizedException();

    // Атомарно: из двух параллельных запросов с одним токеном выиграет один.
    const { count } = await this.prisma.session.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw new UnauthorizedException();
    return this.issue(session.userId, userAgent);
  }

  async logout(rawToken: string | undefined) {
    if (!rawToken) return;
    await this.prisma.session.updateMany({
      where: { refreshTokenHash: hashToken(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Смена пароля: остальные сессии (другие устройства) выходят. */
  async changePassword(userId: string, current: string, next: string, keepToken?: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.passwordHash || !(await verifyPassword(current, user.passwordHash))) {
      throw new UnauthorizedException('Неверный текущий пароль');
    }
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash: await hashPassword(next) },
      }),
      this.prisma.session.updateMany({
        where: {
          userId,
          revokedAt: null,
          ...(keepToken ? { refreshTokenHash: { not: hashToken(keepToken) } } : {}),
        },
        data: { revokedAt: new Date() },
      }),
    ]);
  }

  async rename(userId: string, name: string): Promise<MeResponse> {
    await this.prisma.user.update({ where: { id: userId }, data: { name } });
    return this.me(userId);
  }

  /**
   * Удаление аккаунта: сам пользователь (сессии, членства — каскадом) и бюджеты,
   * где он единственный участник. В общих бюджетах остаются данные других,
   * поэтому их операции переходят к оставшемуся владельцу.
   */
  async deleteAccount(userId: string, password: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
      throw new UnauthorizedException('Неверный пароль');
    }
    await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const memberships = await tx.budgetMember.findMany({
        where: { userId },
        include: { budget: { include: { members: true } } },
      });
      for (const m of memberships) {
        const others = m.budget.members.filter((x) => x.userId !== userId);
        if (others.length === 0) {
          await tx.transaction.deleteMany({ where: { budgetId: m.budgetId } });
          await tx.budget.delete({ where: { id: m.budgetId } });
        } else {
          const heir = others.find((x) => x.role === 'owner') ?? others[0]!;
          if (heir.role !== 'owner') {
            await tx.budgetMember.update({
              where: { budgetId_userId: { budgetId: m.budgetId, userId: heir.userId } },
              data: { role: 'owner' },
            });
          }
          await tx.transaction.updateMany({
            where: { budgetId: m.budgetId, authorId: userId },
            data: { authorId: heir.userId },
          });
        }
      }
      await tx.transaction.deleteMany({ where: { authorId: userId } });
      await tx.user.delete({ where: { id: userId } });
    });
  }

  async me(userId: string): Promise<MeResponse> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        memberships: {
          include: { budget: { include: { _count: { select: { scheduleVersions: true } } } } },
          orderBy: { joinedAt: 'asc' },
        },
      },
    });
    return {
      user: { id: user.id, email: user.email, name: user.name },
      budgets: user.memberships.map((m): MeResponse['budgets'][number] => ({
        id: m.budget.id,
        name: m.budget.name,
        kind: m.budget.kind,
        role: m.role,
        onboarded: m.budget._count.scheduleVersions > 0,
        timezone: m.budget.timezone,
        currency: m.budget.currency,
      })),
    };
  }

  private async revokeAll(userId: string) {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async issue(userId: string, userAgent?: string): Promise<IssuedTokens> {
    const { jwtSecret, accessTtlSec, refreshTtlDays } = config();
    const refreshToken = newRefreshToken();
    const refreshExpiresAt = new Date(Date.now() + refreshTtlDays * 86_400_000);
    await this.prisma.session.create({
      data: {
        userId,
        refreshTokenHash: hashToken(refreshToken),
        userAgent: userAgent?.slice(0, 255) ?? null,
        expiresAt: refreshExpiresAt,
      },
    });
    const accessToken = await this.jwt.signAsync(
      { sub: userId },
      { secret: jwtSecret, expiresIn: accessTtlSec, algorithm: 'HS256' },
    );
    return { accessToken, refreshToken, refreshExpiresAt };
  }
}
