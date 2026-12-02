import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  applyStatementSchema,
  resolveUnsortedSchema,
  type ApplyStatementData,
  type ResolveUnsortedData,
} from '@ostatok/shared';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { BudgetAccess } from '../budgets/budget-access.service';
import { ZodPipe } from '../common/zod.pipe';
import { StatementsService } from './statements.service';
import { UnsortedService } from './unsorted.service';

/** Поле multipart с JSON: пусто — значение по умолчанию, мусор — 400. */
function parseJson<T>(raw: string | undefined, schema: z.ZodType<T>, fallback: T): T {
  if (!raw) return fallback;
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    throw new BadRequestException('Неверные параметры выписки');
  }
}

/** Выписки: файлы не сохраняем — разобрали, показали, забыли. */
@Controller('budgets/:budgetId')
export class StatementsController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly statements: StatementsService,
    private readonly unsorted: UnsortedService,
  ) {}

  @Post('statements/preview')
  @UseInterceptors(FilesInterceptor('files', 10, { limits: { fileSize: 5 * 1024 * 1024 } }))
  async preview(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @Body('accountId', ParseUUIDPipe) accountId: string,
    /** JSON: счёт для каждого файла по порядку (null — определить самим). */
    @Body('fileAccounts') fileAccountsRaw: string | undefined,
    /** JSON: { "договор": "счёт" } — ответы из диалога. */
    @Body('refs') refsRaw: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    if (!files?.length) throw new BadRequestException('Прикрепи файл выписки');
    return this.statements.preview(
      budgetId,
      // multer отдаёт имя в latin1 — возвращаем кириллицу
      files.map((f) => ({
        name: Buffer.from(f.originalname, 'latin1').toString('utf8'),
        buffer: f.buffer,
      })),
      accountId,
      parseJson(fileAccountsRaw, z.array(z.uuid().nullable()).max(10), []),
      parseJson(refsRaw, z.record(z.string().regex(/^\d{6,30}$/), z.uuid()), {}),
    );
  }

  @Post('statements/apply')
  async apply(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(applyStatementSchema)) body: ApplyStatementData,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.statements.apply(budgetId, user.id, body);
  }

  /** Что ещё не разобрано: группы «один получатель». */
  @Get('unsorted')
  async listUnsorted(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    return this.unsorted.list(budgetId);
  }

  @Post('unsorted/resolve')
  @HttpCode(200)
  async resolveUnsorted(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(resolveUnsortedSchema)) body: ResolveUnsortedData,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.unsorted.resolve(budgetId, user.id, body);
  }
}
