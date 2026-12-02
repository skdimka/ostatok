import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  createInviteSchema,
  createSharedBudgetSchema,
  updateMemberSchema,
  updateWishSchema,
  wishInputSchema,
  type UpdateWishInput,
} from '@ostatok/shared';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma.service';
import { BudgetAccess } from './budget-access.service';
import { SharingService } from './sharing.service';

const tokenPipe = new ZodPipe(z.string().regex(/^[A-Za-z0-9_-]{20,100}$/, 'Неверная ссылка'));

@Controller()
export class SharingController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly sharing: SharingService,
    private readonly prisma: PrismaService,
  ) {}

  /** Создать общий бюджет — создатель становится владельцем. */
  @Post('budgets')
  async create(
    @Body(new ZodPipe(createSharedBudgetSchema)) body: { name: string },
    @CurrentUser() user: AuthUser,
  ) {
    return { id: await this.sharing.createShared(user.id, body.name) };
  }

  @Get('budgets/:budgetId/members')
  async members(@Param('budgetId', ParseUUIDPipe) budgetId: string, @CurrentUser() user: AuthUser) {
    await this.access.require(budgetId, user.id);
    return this.sharing.members(budgetId, user.id);
  }

  @Patch('budgets/:budgetId/members/:userId')
  async setRole(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body(new ZodPipe(updateMemberSchema)) body: z.infer<typeof updateMemberSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'owner');
    await this.access.require(budgetId, userId);
    await this.sharing.setRole(budgetId, userId, body.role);
    return this.sharing.members(budgetId, user.id);
  }

  @Delete('budgets/:budgetId/members/:userId')
  @HttpCode(204)
  async remove(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() user: AuthUser,
  ) {
    const role = await this.access.require(budgetId, user.id);
    await this.sharing.remove(budgetId, user.id, role, userId);
  }

  @Post('budgets/:budgetId/invites')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async invite(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(createInviteSchema)) body: z.output<typeof createInviteSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'owner');
    return this.sharing.invite(budgetId, user.id, body.role);
  }

  /** Что за приглашение — показать перед тем, как принять. */
  @Get('invites/:token')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  info(@Param('token', tokenPipe) token: string) {
    return this.sharing.inviteInfo(token);
  }

  @Post('invites/:token/accept')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  accept(@Param('token', tokenPipe) token: string, @CurrentUser() user: AuthUser) {
    return this.sharing.accept(token, user.id);
  }

  // ─── Желания ─────────────────────────────────────────────────────────────

  @Get('budgets/:budgetId/wishes')
  async wishes(@Param('budgetId', ParseUUIDPipe) budgetId: string, @CurrentUser() user: AuthUser) {
    await this.access.require(budgetId, user.id);
    return this.sharing.wishes(budgetId, user.id);
  }

  @Post('budgets/:budgetId/wishes')
  async addWish(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(wishInputSchema)) body: z.output<typeof wishInputSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    await this.prisma.wish.create({
      data: {
        budgetId,
        title: body.title,
        price: body.price === null ? null : BigInt(body.price),
        priority: body.priority,
        createdById: user.id,
      },
    });
    return this.sharing.wishes(budgetId, user.id);
  }

  @Patch('budgets/:budgetId/wishes/:id')
  async updateWish(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateWishSchema)) body: UpdateWishInput,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    await this.sharing.findWish(budgetId, id);
    await this.prisma.wish.update({
      where: { id },
      data: {
        ...body,
        price:
          body.price === undefined ? undefined : body.price === null ? null : BigInt(body.price),
      },
    });
    return this.sharing.wishes(budgetId, user.id);
  }

  /** Голосовать может и тот, у кого только просмотр. */
  @Post('budgets/:budgetId/wishes/:id/vote')
  @HttpCode(200)
  async vote(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    await this.sharing.vote(budgetId, id, user.id);
    return this.sharing.wishes(budgetId, user.id);
  }
}
