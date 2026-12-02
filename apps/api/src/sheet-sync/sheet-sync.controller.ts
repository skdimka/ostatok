import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { sheetSyncInputSchema, type SheetSyncInput, type SheetSyncStatus } from '@ostatok/shared';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { BudgetAccess } from '../budgets/budget-access.service';
import { ZodPipe } from '../common/zod.pipe';
import { SheetSyncService } from './sheet-sync.service';

/** Настройка выгрузки операций в Google Таблицу — только владелец бюджета. */
@Controller('budgets/:budgetId/sheet-sync')
export class SheetSyncController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly sync: SheetSyncService,
  ) {}

  @Get()
  async status(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<SheetSyncStatus> {
    await this.access.require(budgetId, user.id, 'owner');
    return this.sync.status(budgetId);
  }

  @Put()
  async configure(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(sheetSyncInputSchema)) body: SheetSyncInput,
    @CurrentUser() user: AuthUser,
  ): Promise<SheetSyncStatus> {
    await this.access.require(budgetId, user.id, 'owner');
    return this.sync.configure(budgetId, body.url, body.enabled);
  }

  @Post('test')
  @HttpCode(200)
  async test(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<SheetSyncStatus> {
    await this.access.require(budgetId, user.id, 'owner');
    return this.sync.test(budgetId);
  }
}
