import { addDays, matchRule, periodSummary } from '@ostatok/core';
import type { CatalogResponse, RuleDto, SummaryResponse, TransactionDto } from '@ostatok/shared';
import { useState } from 'react';
import { ddmm, formatRub, localToday } from '../lib/format';
import { uuidv7 } from '../lib/uuid';
import { Keypad, pressKey } from './Keypad';

export type EntryPreset =
  | { mode: 'new'; categoryId?: string; articleId?: string | null; amount?: number }
  | { mode: 'edit'; tx: TransactionDto };

export interface EntryResult {
  /** «Запомнить»: создать правило «слово → категория». */
  remember?: { pattern: string; categoryId: string; articleId: string | null };
  id: string;
  body: {
    date: string;
    amount: number;
    categoryId: string | null;
    articleId: string | null;
    incomeTypeId: string | null;
    comment: string | null;
    accountId?: string;
  };
}

/** Строка с клавиатуры → копейки. */
const toKopecks = (s: string) => Math.round(Number((s || '0').replace(',', '.')) * 100);
const fromKopecks = (k: number) => (Math.abs(k) / 100).toString().replace('.', ',');

export function EntrySheet({
  catalog,
  rules = [],
  summary,
  preset,
  onClose,
  onSave,
  onDelete,
  onTransfer,
}: {
  catalog: CatalogResponse;
  /** Правила автокатегорий: слово в комментарии подставляет категорию. */
  rules?: readonly RuleDto[];
  summary: SummaryResponse | undefined;
  preset: EntryPreset;
  onClose: () => void;
  onSave: (r: EntryResult) => void;
  onDelete?: (id: string) => void;
  /** Переключиться на перевод между счетами. */
  onTransfer?: () => void;
}) {
  const tx = preset.mode === 'edit' ? preset.tx : null;
  const [type, setType] = useState<'exp' | 'inc'>(tx && tx.amount > 0 ? 'inc' : 'exp');
  const [amount, setAmount] = useState(
    tx
      ? fromKopecks(tx.amount)
      : preset.mode === 'new' && preset.amount
        ? fromKopecks(preset.amount)
        : '',
  );
  const [categoryId, setCategoryId] = useState<string | null>(
    tx?.categoryId ?? (preset.mode === 'new' ? (preset.categoryId ?? null) : null),
  );
  const [articleId, setArticleId] = useState<string | null>(
    tx?.articleId ?? (preset.mode === 'new' ? (preset.articleId ?? null) : null),
  );
  const [incomeTypeId, setIncomeTypeId] = useState<string | null>(tx?.incomeTypeId ?? null);
  const [comment, setComment] = useState(tx?.comment ?? '');
  // Категорию выбрали руками — правила больше не перебивают выбор.
  const [picked, setPicked] = useState(Boolean(tx || (preset.mode === 'new' && preset.categoryId)));
  const [remember, setRemember] = useState(false);
  const today = localToday();
  const [date, setDate] = useState(tx?.date ?? today);
  const accounts = catalog.accounts;
  const [accountId, setAccountId] = useState(
    tx?.accountId ?? accounts.find((a) => a.includeInRemainder)?.id ?? accounts[0]?.id,
  );
  const [error, setError] = useState<string | null>(null);

  const kop = toKopecks(amount);
  const category = catalog.categories.find((c) => c.id === categoryId);

  function press(k: string) {
    setError(null);
    setAmount((a) => pressKey(a, k));
  }

  // «Запомнить» — для нового слова, которое правило ещё не знает
  const rememberWord = comment.trim().toLowerCase();
  const canRemember =
    type === 'exp' &&
    Boolean(categoryId) &&
    rememberWord.length >= 2 &&
    rememberWord.length <= 60 &&
    matchRule(rules, rememberWord)?.categoryId !== categoryId;

  function save() {
    if (!kop) return setError('Введи сумму');
    if (type === 'exp' && !categoryId) return setError('Выбери категорию');
    if (type === 'inc' && !incomeTypeId) return setError('Выбери, что за доход');
    onSave({
      id: tx?.id ?? uuidv7(),
      body: {
        date,
        amount: type === 'exp' ? -kop : kop,
        categoryId: type === 'exp' ? categoryId : null,
        articleId: type === 'exp' ? articleId : null,
        incomeTypeId: type === 'inc' ? incomeTypeId : null,
        comment: comment.trim() || null,
        ...(accountId ? { accountId } : {}),
      },
      ...(canRemember && remember && categoryId
        ? { remember: { pattern: rememberWord, categoryId, articleId } }
        : {}),
    });
  }

  // Как изменится остаток (только для текущего периода и новой операции).
  let preview: string | null = null;
  if (summary?.isCurrent && !tx && date >= summary.period.start && date <= summary.period.end) {
    const now = summary.totals.remainder;
    if (!kop || (type === 'exp' && !categoryId)) {
      preview = `Остаток сейчас ${formatRub(now)}`;
    } else {
      const expenses = summary.expenses.map((l) => ({ ...l }));
      if (type === 'exp') {
        const line =
          expenses.find(
            (l) => l.categoryId === categoryId && l.articleId === articleId && articleId,
          ) ?? expenses.find((l) => l.categoryId === categoryId && l.articleId === null);
        if (line) line.fact += kop;
        // Категории без плана: трата целиком — перерасход, остаток не меняется кроме денег.
      }
      const after = periodSummary({
        money: summary.totals.money + (type === 'exp' ? -kop : kop),
        expenses,
        incomes: [],
      }).remainder;
      preview =
        after === now
          ? 'Остаток не изменится — это уже в плане ✓'
          : `Остаток ${formatRub(now)} → ${formatRub(after)}`;
    }
  }

  const chip = (on: boolean) => `chip${on ? ' on' : ''}`;

  return (
    <>
      <div className="veil" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label={tx ? 'Изменить операцию' : 'Новая операция'}>
        <button className="sheet-x" onClick={onClose} aria-label="Закрыть">
          ✕
        </button>
        <div className="grab" />
        <div className="seg">
          <button className={type === 'exp' ? 'on' : ''} onClick={() => setType('exp')}>
            Расход
          </button>
          <button className={type === 'inc' ? 'on' : ''} onClick={() => setType('inc')}>
            Доход
          </button>
          {!tx && onTransfer && accounts.length > 1 && (
            <button onClick={onTransfer}>Перевод</button>
          )}
        </div>

        <div className={`amount num ${type === 'exp' ? 'neg' : 'pos'}`}>
          {type === 'exp' ? '−' : '+'}
          {amount || '0'} ₽
        </div>

        <input
          className="input"
          placeholder="Комментарий: «Ярче», «бензин»…"
          value={comment}
          maxLength={200}
          onChange={(e) => {
            const text = e.target.value;
            setComment(text);
            const rule = type === 'exp' && !picked ? matchRule(rules, text) : undefined;
            if (rule) {
              setCategoryId(rule.categoryId);
              setArticleId(rule.articleId);
            }
          }}
        />

        <div className="chips scroll">
          {type === 'exp'
            ? catalog.categories.map((c) => (
                <button
                  key={c.id}
                  className={chip(c.id === categoryId)}
                  onClick={() => {
                    setCategoryId(c.id);
                    setPicked(true);
                    setArticleId(null);
                    setError(null);
                  }}
                >
                  {c.icon} {c.name}
                </button>
              ))
            : catalog.incomeTypes.map((t) => (
                <button
                  key={t.id}
                  className={chip(t.id === incomeTypeId)}
                  onClick={() => {
                    setIncomeTypeId(t.id);
                    setError(null);
                  }}
                >
                  {t.name}
                </button>
              ))}
        </div>

        {type === 'exp' && category && category.articles.length > 0 && (
          <div className="chips scroll">
            <span className="muted" style={{ fontSize: 13, alignSelf: 'center' }}>
              статья:
            </span>
            {category.articles.map((a) => (
              <button
                key={a.id}
                className={chip(a.id === articleId)}
                onClick={() => setArticleId(a.id === articleId ? null : a.id)}
              >
                {a.name}
              </button>
            ))}
          </div>
        )}

        {accounts.length > 1 && (
          <div className="chips scroll">
            {accounts.map((a) => (
              <button
                key={a.id}
                className={chip(a.id === accountId)}
                onClick={() => setAccountId(a.id)}
              >
                {a.type === 'cash' ? '💵' : a.type === 'savings' ? '🏦' : '💳'} {a.name}
              </button>
            ))}
          </div>
        )}

        <div className="chips scroll">
          <button className={chip(date === today)} onClick={() => setDate(today)}>
            Сегодня
          </button>
          <button
            className={chip(date === addDays(today, -1))}
            onClick={() => setDate(addDays(today, -1))}
          >
            Вчера
          </button>
          <label className={chip(date !== today && date !== addDays(today, -1))}>
            {date !== today && date !== addDays(today, -1) ? ddmm(date) : 'Дата…'}
            <input
              type="date"
              value={date}
              max={addDays(today, 365)}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              style={{ width: 0, height: 0, opacity: 0, position: 'absolute' }}
            />
          </label>
        </div>

        <Keypad onPress={press} />

        {canRemember && (
          <label className="ck" style={{ borderTop: 0, padding: '0 0 8px' }}>
            <input type="checkbox" checked={remember} onChange={() => setRemember(!remember)} />
            <span className="t">⚡ запомнить: «{comment.trim()}» → эта категория</span>
          </label>
        )}
        {error ? (
          <p className="error center">{error}</p>
        ) : (
          preview && <div className="hint num">{preview}</div>
        )}

        <button className={`btn${type === 'inc' ? ' plus' : ''}`} onClick={save}>
          {kop ? `Сохранить ${type === 'exp' ? '−' : '+'}${formatRub(kop)}` : 'Сохранить'}
        </button>
        {tx && onDelete && (
          <button className="btn danger" style={{ marginTop: 12 }} onClick={() => onDelete(tx.id)}>
            Удалить
          </button>
        )}
      </div>
    </>
  );
}
