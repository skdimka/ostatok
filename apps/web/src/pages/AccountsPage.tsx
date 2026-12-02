import type { AccountDto, AccountType } from '@ostatok/shared';
import { useState } from 'react';
import { useAccountActions, useAccounts, useCatalog } from '../api/hooks';
import { Keypad, keypadValue, pressKey } from '../components/Keypad';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { formatRub, parseRub } from '../lib/format';

const TYPES: { id: AccountType; label: string; icon: string }[] = [
  { id: 'card', label: 'Карта', icon: '💳' },
  { id: 'cash', label: 'Наличные', icon: '💵' },
  { id: 'savings', label: 'Накопительный', icon: '🏦' },
  { id: 'credit', label: 'Кредитка', icon: '💳' },
];
const icon = (t: AccountType) => TYPES.find((x) => x.id === t)?.icon ?? '💳';

function reconciled(a: AccountDto): string {
  if (!a.lastReconciledAt) return 'ещё не сверяли';
  const d = new Date(a.lastReconciledAt);
  return `сверка ${d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })}`;
}

export function AccountsPage() {
  const { budgetId, openEntry, toast } = useShell();
  const accounts = useAccounts(budgetId);
  const actions = useAccountActions(budgetId);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AccountDto | null>(null);

  const list = accounts.data ?? [];
  const active = list.filter((a) => !a.archived);
  const inRemainder = active.filter((a) => a.includeInRemainder);
  const other = active.filter((a) => !a.includeInRemainder);
  const archived = list.filter((a) => a.archived);

  const row = (a: AccountDto) => (
    <button
      key={a.id}
      className="li"
      style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
      onClick={() => setEditing(a)}
    >
      <span className="ico">{icon(a.type)}</span>
      <span className="t">
        {a.name}
        <small>{reconciled(a)}</small>
      </span>
      <span className={`v num ${a.balance < 0 ? 'neg' : ''}`}>{formatRub(a.balance)}</span>
      <span className="muted">›</span>
    </button>
  );

  return (
    <>
      <BackTitle>Счета</BackTitle>

      {accounts.isPending ? (
        <div className="empty">🦔 Загружаю…</div>
      ) : (
        <>
          <section className="sec">
            <div className="sec-h">
              <span>В остатке</span>
              <b className="num">{formatRub(inRemainder.reduce((s, a) => s + a.balance, 0))}</b>
            </div>
            <div className="list">
              {inRemainder.length ? inRemainder.map(row) : <div className="empty">Нет счетов</div>}
            </div>
            <p className="muted" style={{ fontSize: 12, margin: '8px 4px 0' }}>
              Из этих счетов складываются «Деньги сейчас» на главной.
            </p>
          </section>

          {other.length > 0 && (
            <section className="sec">
              <div className="sec-h">
                <span>Отдельно</span>
                <b className="num">{formatRub(other.reduce((s, a) => s + a.balance, 0))}</b>
              </div>
              <div className="list">{other.map(row)}</div>
              <p className="muted" style={{ fontSize: 12, margin: '8px 4px 0' }}>
                Подушка и накопления: не тратятся на текущие платежи.
              </p>
            </section>
          )}

          <div className="actions">
            {active.length > 1 && (
              <button className="btn ghost" onClick={() => openEntry({ mode: 'transfer' })}>
                🔁 Перевод
              </button>
            )}
            <button className="btn ghost" onClick={() => setAdding(true)}>
              + Счёт
            </button>
          </div>

          {archived.length > 0 && (
            <section className="sec">
              <div className="sec-h">
                <span>В архиве</span>
              </div>
              <div className="list">
                {archived.map((a) => (
                  <div key={a.id} className="li">
                    <span className="ico">{icon(a.type)}</span>
                    <span className="t muted">{a.name}</span>
                    <button
                      className="link"
                      onClick={() => actions.update.mutate({ id: a.id, archived: false })}
                    >
                      вернуть
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {adding && <NewAccountSheet onClose={() => setAdding(false)} />}
      {editing && (
        <AccountSheet
          key={editing.id}
          account={list.find((a) => a.id === editing.id) ?? editing}
          canArchive={active.length > 1}
          onClose={() => setEditing(null)}
          onDone={(text) => {
            setEditing(null);
            toast(text);
          }}
        />
      )}
    </>
  );
}

function NewAccountSheet({ onClose }: { onClose: () => void }) {
  const { budgetId, toast } = useShell();
  const { create } = useAccountActions(budgetId);
  const [type, setType] = useState<AccountType>('card');
  const [name, setName] = useState('');
  const [balance, setBalance] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const kop = balance.trim() ? parseRub(balance) : 0;
    if (kop === null) return setError('Проверь сумму');
    const label = name.trim() || TYPES.find((t) => t.id === type)!.label;
    try {
      await create.mutateAsync({ name: label, type, balance: kop });
      toast(`Счёт «${label}» добавлен`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не получилось');
    }
  }

  return (
    <>
      <div className="veil" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Новый счёт">
        <button className="sheet-x" onClick={onClose} aria-label="Закрыть">
          ✕
        </button>
        <div className="grab" />
        <h3 className="center" style={{ margin: '4px 0 12px', fontWeight: 900 }}>
          Новый счёт
        </h3>
        <div className="chips">
          {TYPES.map((t) => (
            <button
              key={t.id}
              className={`chip${t.id === type ? ' on' : ''}`}
              onClick={() => setType(t.id)}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Название</span>
          <input
            className="input"
            placeholder={TYPES.find((t) => t.id === type)!.label}
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Сколько на нём сейчас</span>
          <input
            className="input big num"
            inputMode="decimal"
            placeholder="0 ₽"
            value={balance}
            onChange={(e) => {
              setBalance(e.target.value);
              setError(null);
            }}
          />
        </label>
        {type === 'savings' && (
          <p className="muted center" style={{ fontSize: 13, margin: '0 0 12px' }}>
            Накопительный не входит в «Деньги сейчас» — это подушка. Можно включить потом.
          </p>
        )}
        {error && <p className="error center">{error}</p>}
        <button className="btn" onClick={save} disabled={create.isPending}>
          Добавить
        </button>
      </div>
    </>
  );
}

/** Карточка счёта: реальный баланс (сверка), «в остатке», переименование, архив. */
function AccountSheet({
  account,
  canArchive,
  onClose,
  onDone,
}: {
  account: AccountDto;
  canArchive: boolean;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const { budgetId } = useShell();
  const actions = useAccountActions(budgetId);
  const catalog = useCatalog(budgetId);
  const [name, setName] = useState(account.name);
  const [inRemainder, setInRemainder] = useState(account.includeInRemainder);
  const [value, setValue] = useState(keypadValue(Math.abs(account.balance)));
  const [negative, setNegative] = useState(account.balance < 0);
  const [fresh, setFresh] = useState(true);
  const [how, setHow] = useState<'start' | 'op'>('start');
  const [lineId, setLineId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const abs = parseRub(value.replace(/,$/, '') || '0') ?? 0;
  const actual = negative ? -abs : abs;
  const diff = actual - account.balance;
  const cats = catalog.data?.categories ?? [];
  const incomes = catalog.data?.incomeTypes ?? [];

  async function save() {
    setError(null);
    if (diff !== 0 && how === 'op' && !lineId)
      return setError(diff < 0 ? 'Выбери категорию расхода' : 'Выбери тип дохода');
    setBusy(true);
    try {
      const patch: { id: string; name?: string; includeInRemainder?: boolean } = { id: account.id };
      if (name.trim() && name.trim() !== account.name) patch.name = name.trim();
      if (inRemainder !== account.includeInRemainder) patch.includeInRemainder = inRemainder;
      if (Object.keys(patch).length > 1) await actions.update.mutateAsync(patch);
      if (diff !== 0) {
        await actions.reconcile.mutateAsync({
          accountId: account.id,
          method: 'manual',
          actual,
          ...(how === 'start'
            ? { fixStart: true }
            : { adjustment: diff < 0 ? { categoryId: lineId! } : { incomeTypeId: lineId! } }),
        });
      }
      onDone(diff !== 0 ? `Баланс «${account.name}» — ${formatRub(actual)} ✅` : 'Сохранено');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не получилось');
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    setBusy(true);
    try {
      await actions.update.mutateAsync({ id: account.id, archived: true });
      onDone(`«${account.name}» в архиве`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не получилось');
      setBusy(false);
    }
  }

  return (
    <>
      <div className="veil" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label={account.name}>
        <button className="sheet-x" onClick={onClose} aria-label="Закрыть">
          ✕
        </button>
        <div className="grab" />
        <input
          className="input"
          style={{ fontWeight: 900 }}
          value={name}
          maxLength={40}
          aria-label="Название счёта"
          onChange={(e) => setName(e.target.value)}
        />
        <p className="muted center" style={{ fontSize: 13, margin: '12px 0 0' }}>
          Сколько сейчас на счёте в банке
        </p>
        <div className={`amount num${negative ? ' neg' : ''}`}>
          {negative ? '−' : ''}
          {value || '0'}&nbsp;₽
        </div>
        <p className="muted center num" style={{ fontSize: 13, margin: 0 }}>
          {diff === 0
            ? `в приложении ${formatRub(account.balance)} — сходится`
            : `в приложении ${formatRub(account.balance)} · разница ${diff > 0 ? '+' : '−'}${formatRub(Math.abs(diff))}`}
        </p>
        <Keypad
          onPress={(k) => {
            setValue(pressKey(value, k, fresh));
            setFresh(false);
          }}
        />
        {(account.type === 'credit' || negative) && (
          <label className="ck" style={{ borderTop: 0, padding: '0 0 8px' }}>
            <input type="checkbox" checked={negative} onChange={() => setNegative(!negative)} />
            <span className="t">Минус — долг по кредитке</span>
          </label>
        )}

        {diff !== 0 && (
          <div className="field">
            <span>Откуда разница</span>
            <div className="seg">
              <button className={how === 'start' ? 'on' : ''} onClick={() => setHow('start')}>
                Выровнять
              </button>
              <button className={how === 'op' ? 'on' : ''} onClick={() => setHow('op')}>
                {diff < 0 ? 'Это расход' : 'Это доход'}
              </button>
            </div>
            <p className="muted" style={{ fontSize: 12, margin: '6px 4px 0' }}>
              {how === 'start'
                ? 'Просто выровняю баланс: траты и план не изменятся. Если что-то посчитано дважды или забыто до старта.'
                : 'Запишу операцию на разницу — она попадёт в факт периода.'}
            </p>
            {how === 'op' && (
              <div className="chips scroll">
                {(diff < 0 ? cats : incomes).map((c) => (
                  <button
                    key={c.id}
                    className={`chip${c.id === lineId ? ' on' : ''}`}
                    onClick={() => setLineId(c.id)}
                  >
                    {'icon' in c && c.icon ? `${c.icon} ` : ''}
                    {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <label className="ck" style={{ borderTop: 0 }}>
          <input
            type="checkbox"
            checked={inRemainder}
            onChange={() => setInRemainder(!inRemainder)}
          />
          <span className="t">
            Считать в остатке
            <small>деньги этого счёта идут на текущие траты</small>
          </span>
        </label>

        {error && <p className="error center">{error}</p>}
        <button className="btn" onClick={() => void save()} disabled={busy}>
          Сохранить
        </button>
        {canArchive && (
          <button
            className="link"
            style={{ display: 'block', margin: '12px auto 0', color: 'var(--muted)' }}
            onClick={() => void archive()}
            disabled={busy}
          >
            Убрать счёт в архив
          </button>
        )}
      </div>
    </>
  );
}
