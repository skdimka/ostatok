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
  Put,
  Res,
} from '@nestjs/common';
import {
  closePeriodSchema,
  createAccountSchema,
  isoDateSchema,
  reconcileSchema,
  transferInputSchema,
  updateAccountSchema,
  type ClosePeriodData,
  type CreateAccountInput,
  type ReconcileData,
  type TransferData,
  type UpdateAccountInput,
} from '@ostatok/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { AccountsService } from './accounts.service';
import { BudgetAccess } from './budget-access.service';
import { CloseService } from './close.service';

const periodKeyPipe = new ZodPipe(z.union([z.literal('current'), isoDateSchema]));

@Controller('budgets/:budgetId')
export class AccountsController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly accounts: AccountsService,
    private readonly closing: CloseService,
  ) {}

  @Get('accounts')
  async list(@Param('budgetId', ParseUUIDPipe) budgetId: string, @CurrentUser() user: AuthUser) {
    await this.access.require(budgetId, user.id);
    return this.accounts.list(budgetId);
  }

  @Post('accounts')
  async create(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(createAccountSchema)) body: CreateAccountInput,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.accounts.create(budgetId, body);
  }

  @Patch('accounts/:id')
  async update(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateAccountSchema)) body: UpdateAccountInput,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.accounts.update(budgetId, id, body);
  }

  @Post('accounts/:id/reconciliations')
  async reconcile(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(reconcileSchema)) body: ReconcileData,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.accounts.reconcile(budgetId, user.id, id, body);
  }

  /** PUT с id от клиента: 201 — создан, 200 — изменён или повтор. */
  @Put('transfers/:id')
  async putTransfer(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(transferInputSchema)) body: TransferData,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    const { created, legs } = await this.accounts.putTransfer(budgetId, user.id, id, body);
    res.status(created ? 201 : 200);
    return legs;
  }

  @Delete('transfers/:id')
  @HttpCode(204)
  async deleteTransfer(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    await this.accounts.deleteTransfer(budgetId, id);
  }

  @Get('periods/:key/close')
  async closePreview(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('key', periodKeyPipe) key: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    return this.closing.preview(budgetId, key);
  }

  @Post('periods/:key/close')
  @HttpCode(200)
  async close(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('key', periodKeyPipe) key: string,
    @Body(new ZodPipe(closePeriodSchema)) body: ClosePeriodData,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.closing.close(budgetId, user.id, key, body);
  }
}
