import {
  BadRequestException,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { SheetSyncStatus } from '@ostatok/shared';
import { randomBytes } from 'node:crypto';
import { toIso } from '../common/dates';
import { toNumber } from '../common/money';
import { PrismaService } from '../prisma.service';
import { appsScript } from './apps-script';

interface OldValues {
  date: string;
  amount: number;
  categoryId: string | null;
  articleId: string | null;
  incomeTypeId: string | null;
  deleted: boolean;
}

interface Op {
  id: string;
  delete?: true;
  kind?: 'exp' | 'inc';
  date?: string;
  category?: string;
  article?: string;
  comment?: string;
  amount?: number;
  old?: { kind: 'exp' | 'inc'; date: string; category: string; article: string; amount: number };
}

const BATCH = 100;
const rub = (kop: number | bigint) => Math.abs(toNumber(BigInt(kop))) / 100;

/**
 * Операции → Google Таблица пользователя. Изменения ставит в очередь триггер БД,
 * здесь они пачками уходят в веб-приложение Apps Script; при ошибке — повтор с паузой.
 */
@Injectable()
export class SheetSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('SheetSync');
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env['SHEET_SYNC_WORKER'] === 'off') return;
    this.timer = setInterval(() => void this.tick(), 15_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async ensure(budgetId: string) {
    return this.prisma.sheetSync.upsert({
      where: { budgetId },
      create: { budgetId, secret: randomBytes(24).toString('base64url') },
      update: {},
    });
  }

  async status(budgetId: string): Promise<SheetSyncStatus> {
    const s = await this.ensure(budgetId);
    const pending = await this.prisma.sheetSyncJob.count({ where: { budgetId } });
    return {
      url: s.url,
      enabled: s.enabled,
      lastOkAt: s.lastOkAt?.toISOString() ?? null,
      lastError: s.lastError,
      pending,
      script: appsScript(s.secret),
    };
  }

  async configure(budgetId: string, url: string | null, enabled: boolean) {
    if (enabled && !url) throw new BadRequestException('Вставьте адрес веб-приложения');
    const strict = process.env['SHEET_SYNC_ANY_URL'] !== '1'; // в тестах — локальный сервер
    if (url && strict) {
      if (/\/dev$/.test(url))
        throw new BadRequestException(
          'Это тестовый адрес (/dev) — нужен из «Новое развёртывание», на /exec',
        );
      if (!/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(url))
        throw new BadRequestException(
          'Нужен URL веб-приложения: https://script.google.com/macros/s/…/exec',
        );
    }
    const before = await this.ensure(budgetId);
    if (enabled && (url !== before.url || !before.lastOkAt))
      throw new BadRequestException('Сначала проверьте связь с таблицей');
    await this.prisma.sheetSync.update({
      where: { budgetId },
      // Новый адрес — связь надо проверить заново
      data: { url, enabled, lastError: null, ...(url !== before.url ? { lastOkAt: null } : {}) },
    });
    if (!enabled) await this.prisma.sheetSyncJob.deleteMany({ where: { budgetId } });
    return this.status(budgetId);
  }

  /** Проверка связи: пустая пачка — скрипт отвечает ok, если секрет совпал. */
  async test(budgetId: string): Promise<SheetSyncStatus> {
    const s = await this.ensure(budgetId);
    if (!s.url) throw new BadRequestException('Сначала вставьте адрес веб-приложения');
    try {
      await this.send(s.url, s.secret, []);
      await this.prisma.sheetSync.update({
        where: { budgetId },
        data: { lastOkAt: new Date(), lastError: null },
      });
    } catch (e) {
      await this.prisma.sheetSync.update({
        where: { budgetId },
        data: { lastError: (e as Error).message },
      });
    }
    return this.status(budgetId);
  }

  /**
   * Отправка пачки в Apps Script. Выполнившийся скрипт Google отвечает 302 на
   * script.googleusercontent.com — этот адрес из некоторых сетей недоступен, поэтому
   * за телом ответа не ходим: 302 туда = записано. Исключение в скрипте (неверный
   * секрет, ошибка листа) приходит страницей ошибки прямо с script.google.com.
   */
  private async send(url: string, secret: string, ops: Op[]) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret, ops }),
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    });
    const location = res.headers.get('location') ?? '';
    if (res.status >= 300 && res.status < 400) {
      if (/^https:\/\/script\.googleusercontent\.com\//.test(location)) return;
      if (/accounts\.google\.com/.test(location))
        throw new Error('Google просит вход — в развёртывании доступ должен быть «Все»');
      throw new Error(`Неожиданное перенаправление: ${location.slice(0, 80)}`);
    }
    const text = await res.text();
    if (res.ok && text.trim().startsWith('{')) {
      // Локальный тестовый сервер и старый вариант скрипта отвечают JSON напрямую
      const body = JSON.parse(text) as { ok?: boolean; error?: string };
      if (body.ok) return;
      throw new Error(
        body.error === 'bad secret'
          ? 'Неверный секрет в скрипте'
          : (body.error ?? 'ошибка скрипта'),
      );
    }
    if (/OSTATOK: bad secret/.test(text))
      throw new Error('Неверный секрет — скопируйте код из приложения заново');
    if (res.status === 404) throw new Error('Скрипт не найден — проверьте адрес /exec');
    const msg = /<div[^>]*>([^<]{5,200})<\/div>/.exec(text)?.[1]?.trim();
    throw new Error(`Таблица ответила ошибкой (HTTP ${res.status})${msg ? `: ${msg}` : ''}`);
  }

  /** Одна итерация: по пачке на бюджет. */
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.prisma.sheetSyncJob.findMany({
        where: { nextAt: { lte: new Date() } },
        select: { budgetId: true },
        distinct: ['budgetId'],
      });
      for (const { budgetId } of due) await this.flush(budgetId);
    } catch (e) {
      this.log.error(e);
    } finally {
      this.running = false;
    }
  }

  async flush(budgetId: string) {
    const s = await this.prisma.sheetSync.findUnique({ where: { budgetId } });
    if (!s?.enabled || !s.url) {
      await this.prisma.sheetSyncJob.deleteMany({ where: { budgetId } });
      return;
    }
    const jobs = await this.prisma.sheetSyncJob.findMany({
      where: { budgetId, nextAt: { lte: new Date() } },
      orderBy: { id: 'asc' },
      take: BATCH * 3,
    });
    if (!jobs.length) return;
    // По операции: самое раннее «до» и итоговое состояние
    const byTx = new Map<string, { ids: bigint[]; old: OldValues | null }>();
    for (const j of jobs) {
      const g = byTx.get(j.transactionId) ?? { ids: [], old: null };
      g.ids.push(j.id);
      if (!g.old && j.old) g.old = j.old as unknown as OldValues;
      byTx.set(j.transactionId, g);
    }
    const txIds = [...byTx.keys()].slice(0, BATCH);
    const ops = await this.buildOps(budgetId, txIds, byTx);
    const jobIds = txIds.flatMap((t) => byTx.get(t)!.ids);
    try {
      await this.send(s.url, s.secret, ops);
      await this.prisma.$transaction([
        this.prisma.sheetSyncJob.deleteMany({ where: { id: { in: jobIds } } }),
        this.prisma.sheetSync.update({
          where: { budgetId },
          data: { lastOkAt: new Date(), lastError: null },
        }),
      ]);
    } catch (e) {
      const attempts =
        Math.max(...jobs.filter((j) => jobIds.includes(j.id)).map((j) => j.attempts)) + 1;
      const delayMin = Math.min(2 ** attempts, 60);
      await this.prisma.$transaction([
        this.prisma.sheetSyncJob.updateMany({
          where: { id: { in: jobIds } },
          data: { attempts, nextAt: new Date(Date.now() + delayMin * 60_000) },
        }),
        this.prisma.sheetSync.update({
          where: { budgetId },
          data: { lastError: (e as Error).message },
        }),
      ]);
      this.log.warn(`budget ${budgetId}: ${(e as Error).message}`);
    }
  }

  private async buildOps(
    budgetId: string,
    txIds: string[],
    byTx: Map<string, { old: OldValues | null }>,
  ): Promise<Op[]> {
    const [txs, cats, arts, incs] = await Promise.all([
      this.prisma.transaction.findMany({ where: { id: { in: txIds } } }),
      this.prisma.category.findMany({ where: { budgetId } }),
      this.prisma.article.findMany({ where: { category: { budgetId } } }),
      this.prisma.incomeType.findMany({ where: { budgetId } }),
    ]);
    const cat = new Map(cats.map((c) => [c.id, c]));
    const art = new Map(arts.map((a) => [a.id, a.name]));
    const inc = new Map(incs.map((i) => [i.id, i]));
    const tx = new Map(txs.map((t) => [t.id, t]));

    const oldOf = (o: OldValues | null): Op['old'] => {
      if (!o || o.deleted) return undefined;
      if (o.incomeTypeId) {
        const t = inc.get(o.incomeTypeId);
        return t
          ? { kind: 'inc', date: o.date, category: t.name, article: '', amount: rub(o.amount) }
          : undefined;
      }
      const c = o.categoryId ? cat.get(o.categoryId) : undefined;
      if (!c) return undefined;
      return {
        kind: 'exp',
        date: o.date,
        category: c.name,
        article: o.articleId ? (art.get(o.articleId) ?? '') : '',
        amount: rub(o.amount),
      };
    };

    return txIds.map((id) => {
      const t = tx.get(id);
      const old = oldOf(byTx.get(id)!.old);
      const c = t?.categoryId ? cat.get(t.categoryId) : undefined;
      const i = t?.incomeTypeId ? inc.get(t.incomeTypeId) : undefined;
      // Удалена, перевод или ещё не разобрана — строки в таблице быть не должно
      const live = t && !t.deletedAt && !t.transferId && ((c && !c.system) || (i && !i.system));
      if (!live) return { id, delete: true, ...(old ? { old } : {}) };
      return {
        id,
        kind: t.amount < 0n ? 'exp' : 'inc',
        date: toIso(t.date),
        category: (t.amount < 0n ? c?.name : i?.name) ?? '',
        article: t.amount < 0n && t.articleId ? (art.get(t.articleId) ?? '') : '',
        comment: t.comment ?? '',
        amount: rub(t.amount),
        ...(old ? { old } : {}),
      };
    });
  }
}
