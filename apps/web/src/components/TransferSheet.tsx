import type { AccountDto } from '@ostatok/shared';
import { useState } from 'react';
import { formatRub, localToday, parseRub } from '../lib/format';
import type { TxView } from '../lib/transfers';
import { uuidv7 } from '../lib/uuid';

export interface TransferResult {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  date: string;
  comment: string | null;
}

const ICON: Record<string, string> = { card: '💳', cash: '💵', savings: '🏦', credit: '💳' };

/** Перевод между своими счетами: не доход и не расход. */
export function TransferSheet({
  accounts,
  edit,
  toAccountId,
  onClose,
  onSave,
  onDelete,
}: {
  accounts: AccountDto[];
  edit?: TxView;
  /** Куда переводим по умолчанию (например, счёт цели). */
  toAccountId?: string;
  onClose: () => void;
  onSave: (t: TransferResult) => void;
  onDelete?: (transferId: string) => void;
}) {
  const active = accounts.filter((a) => !a.archived);
  const [from, setFrom] = useState(
    edit?.accountId ?? active.find((a) => a.includeInRemainder && a.id !== toAccountId)?.id ?? '',
  );
  const [to, setTo] = useState(
    edit?.toAccountId ??
      toAccountId ??
      active.find((a) => a.type === 'savings')?.id ??
      active.find((a) => a.id !== from)?.id ??
      '',
  );
  const [amount, setAmount] = useState(edit ? String(-edit.amount / 100).replace('.', ',') : '');
  const [comment, setComment] = useState(edit?.comment ?? '');
  const [error, setError] = useState<string | null>(null);
  const kop = parseRub(amount);

  function save() {
    if (!kop || kop <= 0) return setError('Введи сумму');
    if (!from || !to || from === to) return setError('Выбери два разных счёта');
    onSave({
      id: edit?.transferId ?? uuidv7(),
      fromAccountId: from,
      toAccountId: to,
      amount: kop,
      date: edit?.date ?? localToday(),
      comment: comment.trim() || null,
    });
  }

  const chips = (value: string, set: (id: string) => void, exclude?: string) => (
    <div className="chips">
      {active.map((a) => (
        <button
          key={a.id}
          className={`chip${a.id === value ? ' on' : ''}`}
          disabled={a.id === exclude}
          style={a.id === exclude ? { opacity: 0.4 } : undefined}
          onClick={() => {
            set(a.id);
            setError(null);
          }}
        >
          {ICON[a.type]} {a.name} <span className="muted num">{formatRub(a.balance)}</span>
        </button>
      ))}
    </div>
  );

  return (
    <>
      <div className="veil" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Перевод между счетами">
        <button className="sheet-x" onClick={onClose} aria-label="Закрыть">
          ✕
        </button>
        <div className="grab" />
        <h3 className="center" style={{ margin: '4px 0 10px', fontWeight: 900 }}>
          🔁 Перевод между счетами
        </h3>
        <div className="field">
          <span>Откуда</span>
          {chips(from, setFrom, to)}
        </div>
        <div className="field">
          <span>Куда</span>
          {chips(to, setTo, from)}
        </div>
        <label className="field">
          <span>Сумма</span>
          <input
            className="input big num"
            inputMode="decimal"
            placeholder="0 ₽"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setError(null);
            }}
          />
        </label>
        <input
          className="input"
          placeholder="Комментарий"
          value={comment}
          maxLength={200}
          onChange={(e) => setComment(e.target.value)}
        />
        {error && <p className="error center">{error}</p>}
        <p className="muted center" style={{ fontSize: 13, margin: '10px 0' }}>
          Перевод не расход: план не меняется. «Деньги сейчас» уменьшатся, только если счёт «куда»
          не входит в остаток.
        </p>
        <button className="btn" onClick={save}>
          {kop ? `Перевести ${formatRub(kop)}` : 'Перевести'}
        </button>
        {edit?.transferId && onDelete && (
          <button
            className="btn danger"
            style={{ marginTop: 12 }}
            onClick={() => onDelete(edit.transferId!)}
          >
            Удалить перевод
          </button>
        )}
      </div>
    </>
  );
}
