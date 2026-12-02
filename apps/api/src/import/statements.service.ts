import { BadRequestException, Injectable } from '@nestjs/common';
import { addDays, matchRule } from '@ostatok/core';
import type { ApplyStatementData, StatementPreview } from '@ostatok/shared';
import { randomUUID } from 'node:crypto';
import { fromIso, toIso } from '../common/dates';
import { toNumber } from '../common/money';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { parsePdfRows, pdfRows } from './pdf-statement';
import { counterContract, decodeCsv, groupKey, parseStatement, rulePattern } from './statements';
import { UnsortedService } from './unsorted.service';

/** Операция считается уже записанной, если совпали счёт и сумма, а дата — в пределах 2 дней. */
const DATE_SLACK = 2;
const DAY = 86_400_000;

type Line = StatementPreview['lines'][number];

@Injectable()
export class StatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly unsorted: UnsortedService,
  ) {}

  /**
   * Разбор выписок без записи в базу:
   * 1) файл → счёт: по номеру договора из шапки или выбранный;
   * 2) «перевод на договор N» своего счёта → перевод между счетами, вторая половина
   *    из другой выписки не дублируется;
   * 3) уже записанное (в т. ч. объединённое: одна запись = 2–3 строки) отмечается;
   * 4) остальное — по правилам или в группы «один получатель» для одного вопроса.
   */
  async preview(
    budgetId: string,
    files: { name: string; buffer: Buffer }[],
    defaultAccountId: string,
    fileAccounts: (string | null)[] = [],
    /** Ответы из диалога: договор → свой счёт (ещё не сохранены). */
    refs: Record<string, string> = {},
  ): Promise<StatementPreview> {
    const accounts = await this.prisma.account.findMany({ where: { budgetId, archivedAt: null } });
    const own = new Set(accounts.map((a) => a.id));
    if (!own.has(defaultAccountId)) throw new BadRequestException('Неизвестный счёт');
    if ([...fileAccounts, ...Object.values(refs)].some((id) => id && !own.has(id)))
      throw new BadRequestException('Неизвестный счёт');
    const byRef = new Map(accounts.filter((a) => a.bankRef).map((a) => [a.bankRef!, a.id]));
    for (const [ref, id] of Object.entries(refs)) byRef.set(ref, id);
    const rules = await this.prisma.categorizationRule.findMany({ where: { budgetId } });

    const last = await this.prisma.transaction.findFirst({
      where: {
        budgetId,
        deletedAt: null,
        source: { not: 'reconciliation' },
        AND: [
          { NOT: { category: { system: { not: null } } } },
          { NOT: { incomeType: { system: { not: null } } } },
        ],
      },
      orderBy: { date: 'desc' },
      select: { date: true },
    });
    const out: StatementPreview = {
      lastEntryDate: last ? toIso(last.date) : null,
      files: [],
      lines: [],
    };
    const parsedFiles = [];
    for (const f of files) {
      let parsed;
      try {
        // PDF узнаём по сигнатуре, а не по имени файла
        parsed =
          f.buffer.subarray(0, 5).toString('latin1') === '%PDF-'
            ? parsePdfRows(await pdfRows(f.buffer))
            : parseStatement(decodeCsv(f.buffer));
      } catch (e) {
        throw new BadRequestException(
          `${f.name}: ${e instanceof Error ? e.message : 'не разобрать'}`,
        );
      }
      if (parsed.format === 'pdf' && parsed.lines.length === 0)
        throw new BadRequestException(
          `${f.name}: не нашёл операций в PDF. Если это скан или справка — нужна выписка по счёту`,
        );
      parsedFiles.push(parsed);
    }
    // Договор из шапки файла → счёт файла (известный или выбранный) — до разбора строк,
    // чтобы переводы на этот договор из других выписок узнались
    const fileAccountOf = parsedFiles.map((parsed, fi) => {
      const contract = parsed.contract ?? null;
      const known = contract ? byRef.get(contract) : undefined;
      const accountId = fileAccounts[fi] ?? known ?? defaultAccountId;
      // Счёт файла (узнанный, выбранный или по умолчанию) — владелец этого договора
      if (contract) byRef.set(contract, accountId);
      return { contract, known, accountId };
    });
    for (const [fi, parsed] of parsedFiles.entries()) {
      const f = files[fi]!;
      const { contract, known, accountId: fileAccount } = fileAccountOf[fi]!;
      out.files.push({
        name: f.name,
        format: parsed.format,
        lines: parsed.lines.length,
        skipped: parsed.skipped,
        contract,
        accountId: fileAccount,
        recognized: Boolean(known) && !fileAccounts[fi],
      });
      for (const l of parsed.lines) {
        // Карта *1111 → счёт, в названии которого есть 1111
        const byCard = l.cardTail ? accounts.find((a) => a.name.includes(l.cardTail!)) : undefined;
        const accountId = byCard?.id ?? fileAccount;
        const counterRef = counterContract(l.description);
        const other = counterRef ? byRef.get(counterRef) : undefined;
        const isTransfer = Boolean(other) && other !== accountId;
        const rule = !isTransfer && l.amount < 0 ? matchRule(rules, l.description) : undefined;
        out.lines.push({
          file: fi,
          date: l.date,
          amount: l.amount,
          description: l.description,
          accountId,
          status: isTransfer ? 'transfer' : rule ? 'rule' : 'unknown',
          categoryId: rule?.categoryId ?? null,
          articleId: rule?.articleId ?? null,
          transferAccountId: isTransfer ? other! : null,
          counterRef,
          group: groupKey(l.description),
        });
      }
    }
    if (!out.lines.length) return out;

    pairTransfers(out.lines);
    await this.markExisting(budgetId, out.lines);
    return out;
  }

  /** Уже записанное: та же сумма на том же счёте ±2 дня, или сумма 2–3 строк. */
  private async markExisting(budgetId: string, lines: Line[]) {
    const dates = lines.map((l) => l.date).sort();
    const existing = await this.prisma.transaction.findMany({
      where: {
        budgetId,
        deletedAt: null,
        date: {
          gte: fromIso(addDays(dates[0]!, -DATE_SLACK)),
          lte: fromIso(addDays(dates.at(-1)!, DATE_SLACK)),
        },
      },
      select: { id: true, accountId: true, amount: true, date: true, transferId: true },
    });
    const near = (a: string, b: string) =>
      Math.abs(Date.parse(a) - Date.parse(b)) <= DATE_SLACK * DAY;
    const used = new Set<string>();
    // Сначала точная дата, потом ±2 дня; перевод ищем среди переводов, остальное — среди
    // обычных операций (иначе трата «забирает» перевод на ту же сумму), в конце — любое
    const passes: { exact: boolean; sameKind: boolean }[] = [
      { exact: true, sameKind: true },
      { exact: false, sameKind: true },
      { exact: false, sameKind: false },
    ];
    for (const pass of passes) {
      for (const l of lines) {
        if (l.status === 'exists') continue;
        const isTransfer = l.status === 'transfer';
        const match = existing.find(
          (t) =>
            !used.has(t.id) &&
            t.accountId === l.accountId &&
            toNumber(t.amount) === l.amount &&
            (pass.exact ? toIso(t.date) === l.date : near(toIso(t.date), l.date)) &&
            (!pass.sameKind || Boolean(t.transferId) === isTransfer),
        );
        if (match) {
          used.add(match.id);
          l.status = 'exists';
        }
      }
    }

    // Записывают и объединённо: одна запись = сумма 2–3 строк выписки и наоборот
    const free = () => lines.filter((l) => l.status !== 'exists' && l.amount < 0);
    for (const t of existing) {
      if (used.has(t.id) || toNumber(t.amount) >= 0) continue;
      const pool = free().filter((l) => l.accountId === t.accountId && near(l.date, toIso(t.date)));
      const combo = findCombo(
        pool.map((l) => l.amount),
        toNumber(t.amount),
      );
      if (combo) {
        used.add(t.id);
        for (const i of combo) pool[i]!.status = 'exists';
      }
    }
    for (const l of free()) {
      const pool = existing.filter(
        (t) =>
          !used.has(t.id) &&
          toNumber(t.amount) < 0 &&
          t.accountId === l.accountId &&
          near(toIso(t.date), l.date),
      );
      const combo = findCombo(
        pool.map((t) => toNumber(t.amount)),
        l.amount,
      );
      if (combo) {
        for (const i of combo) used.add(pool[i]!.id);
        l.status = 'exists';
      }
    }
  }

  async apply(budgetId: string, userId: string, input: ApplyStatementData) {
    const ids = (sel: (l: ApplyStatementData['lines'][number]) => string | null) => [
      ...new Set(input.lines.map(sel).filter((x): x is string => Boolean(x))),
    ];
    const accountIds = [
      ...new Set([
        ...ids((l) => l.accountId),
        ...ids((l) => l.transferAccountId),
        ...input.bankRefs.map((r) => r.accountId),
      ]),
    ];
    const [acc, cat, inc, art] = await Promise.all([
      this.prisma.account.count({ where: { budgetId, id: { in: accountIds } } }),
      this.prisma.category.count({ where: { budgetId, id: { in: ids((l) => l.categoryId) } } }),
      this.prisma.incomeType.count({ where: { budgetId, id: { in: ids((l) => l.incomeTypeId) } } }),
      this.prisma.article.findMany({
        where: { id: { in: ids((l) => l.articleId) }, category: { budgetId } },
        select: { id: true, categoryId: true },
      }),
    ]);
    const artCat = new Map(art.map((a) => [a.id, a.categoryId]));
    if (
      acc !== accountIds.length ||
      cat !== ids((l) => l.categoryId).length ||
      inc !== ids((l) => l.incomeTypeId).length ||
      input.lines.some((l) => l.articleId && artCat.get(l.articleId) !== l.categoryId)
    )
      throw new BadRequestException('Неизвестный счёт, категория или тип дохода');

    // «Разберу позже» — в служебные «Не разобрано»
    const sink = input.lines.some((l) => l.unsorted) ? await this.unsorted.ensure(budgetId) : null;
    const data: Prisma.TransactionCreateManyInput[] = [];
    let transfers = 0;
    let later = 0;
    for (const l of input.lines) {
      const base = {
        budgetId,
        authorId: userId,
        date: fromIso(l.date),
        comment: l.comment?.slice(0, 200) || null,
        source: 'statement' as const,
      };
      if (l.unsorted && sink) {
        data.push({
          id: randomUUID(),
          ...base,
          accountId: l.accountId,
          amount: BigInt(l.amount),
          categoryId: l.amount < 0 ? sink.categoryId : null,
          incomeTypeId: l.amount > 0 ? sink.incomeTypeId : null,
        });
        later++;
        continue;
      }
      if (l.transferAccountId) {
        // Перевод: минус на одном своём счёте, плюс на другом
        const transferId = randomUUID();
        const abs = BigInt(Math.abs(l.amount));
        const [from, to] =
          l.amount < 0 ? [l.accountId, l.transferAccountId] : [l.transferAccountId, l.accountId];
        data.push(
          { id: randomUUID(), ...base, transferId, accountId: from, amount: -abs },
          { id: randomUUID(), ...base, transferId, accountId: to, amount: abs },
        );
        transfers++;
        continue;
      }
      data.push({
        id: randomUUID(),
        ...base,
        accountId: l.accountId,
        amount: BigInt(l.amount),
        categoryId: l.amount < 0 ? l.categoryId : null,
        articleId: l.amount < 0 ? l.articleId : null,
        incomeTypeId: l.amount > 0 ? l.incomeTypeId : null,
      });
    }

    let rules = 0;
    await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.transaction.createMany({ data });
      for (const r of input.bankRefs) {
        await tx.account.update({ where: { id: r.accountId }, data: { bankRef: r.ref } });
      }
      const seen = new Set<string>();
      for (const l of input.lines) {
        if (!l.remember || l.amount > 0 || l.transferAccountId || !l.comment) continue;
        const pattern = rulePattern(l.comment);
        if (!pattern || seen.has(pattern)) continue;
        seen.add(pattern);
        await tx.categorizationRule.upsert({
          where: { budgetId_pattern: { budgetId, pattern } },
          create: { budgetId, pattern, categoryId: l.categoryId!, articleId: l.articleId },
          update: { categoryId: l.categoryId!, articleId: l.articleId },
        });
        rules++;
      }
    });
    return { added: data.length - transfers * 2 - later, transfers, later, rules };
  }
}

/**
 * Перевод между своими счетами виден в обеих выписках: «−5 000 на договор N»
 * в одной и «+5 000» в выписке счёта N. Вторую половину отмечаем как уже учтённую.
 */
export function pairTransfers(lines: Line[]) {
  for (const a of lines) {
    if (a.status !== 'transfer' || !a.transferAccountId) continue;
    const b = lines.find(
      (x) =>
        x !== a &&
        x.file !== a.file &&
        x.status !== 'exists' &&
        x.accountId === a.transferAccountId &&
        x.amount === -a.amount &&
        Math.abs(Date.parse(x.date) - Date.parse(a.date)) <= DAY,
    );
    if (b) b.status = 'exists';
  }
}

/** Индексы 2–3 сумм, дающих target (пул маленький — в пределах пары дней). */
export function findCombo(amounts: readonly number[], target: number): number[] | null {
  const n = Math.min(amounts.length, 40);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (amounts[i]! + amounts[j]! === target) return [i, j];
      for (let k = j + 1; k < n; k++)
        if (amounts[i]! + amounts[j]! + amounts[k]! === target) return [i, j, k];
    }
  return null;
}
