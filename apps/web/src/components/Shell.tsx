import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { installAutoUpdate } from '../lib/autoUpdate';
import { installGestures } from '../lib/gestures';
import { NavLink, Outlet } from 'react-router';
import {
  useAccountActions,
  useAccounts,
  useCatalog,
  useRuleActions,
  useRules,
  useSummary,
  useTransactionWriter,
} from '../api/hooks';
import type { MeResponse } from '@ostatok/shared';
import { setCurrency } from '../lib/format';
import type { TxView } from '../lib/transfers';
import { EntrySheet, type EntryPreset, type EntryResult } from './EntrySheet';
import { TransferSheet, type TransferResult } from './TransferSheet';

/** Что открыть в шторке: операцию или перевод (новый или существующий). */
export type SheetPreset = EntryPreset | { mode: 'transfer'; tx?: TxView; toAccountId?: string };

type Budget = MeResponse['budgets'][number];

interface ShellApi {
  budgetId: string;
  /** Открытый бюджет и все бюджеты пользователя — для переключателя. */
  budget: Budget;
  budgets: Budget[];
  /** Роль в открытом бюджете: просмотр — без кнопки «+». */
  canEdit: boolean;
  /** Операция по строке: перевод откроется в шторке перевода. */
  openEntry: (preset?: SheetPreset) => void;
  toast: (text: string) => void;
  /** Удалить операцию (перевод — обе половины). */
  deleteTx: (tx: { id: string; transferId: string | null }) => void;
}

const ShellContext = createContext<ShellApi | null>(null);

export function useShell(): ShellApi {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error('useShell вне Shell');
  return ctx;
}

/** Каркас приложения: нижняя навигация, кнопка «+», шторка ввода, тосты, отправка офлайн-очереди. */
export function Shell({ budgetId, budgets }: { budgetId: string; budgets: Budget[] }) {
  const budget = budgets.find((b) => b.id === budgetId)!;
  // До рендера детей: все суммы ниже — в валюте этого бюджета
  setCurrency(budget.currency);
  const canEdit = budget.role !== 'viewer';
  const catalog = useCatalog(budgetId);
  const summary = useSummary(budgetId, 'current');
  const writer = useTransactionWriter(budgetId);
  const accounts = useAccounts(budgetId);
  const accountActions = useAccountActions(budgetId);
  const rules = useRules(budgetId);
  const ruleActions = useRuleActions(budgetId);
  const [preset, setPreset] = useState<SheetPreset | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const toast = useCallback((text: string) => {
    setToastText(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToastText(null), 2200);
  }, []);

  useEffect(() => installGestures(), []);

  useEffect(() => {
    const u = installAutoUpdate();
    if (u.justUpdated) toast('Приложение обновилось ✨');
    return u.stop;
  }, [toast]);

  // Очередь уходит при старте, при появлении сети и раз в 30 секунд.
  const flush = writer.flush;
  useEffect(() => {
    const run = () => {
      flush().then(({ rejected }) => {
        if (rejected.length) toast(`Не сохранилось: ${rejected[0]}`);
      });
    };
    run();
    window.addEventListener('online', run);
    const id = window.setInterval(run, 30_000);
    return () => {
      window.removeEventListener('online', run);
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [budgetId]);

  async function handleSave({ id, body, remember }: EntryResult) {
    if (remember) ruleActions.save.mutate(remember);
    const before = summary.data?.totals.remainder;
    setPreset(null);
    const { rejected } = await writer.save(id, body);
    if (rejected.length) return toast(`Не сохранилось: ${rejected[0]}`);
    if (!navigator.onLine) return toast('Записано, отправлю, когда появится сеть 📡');
    const after = await summary.refetch();
    const now = after.data?.totals.remainder;
    if (before !== undefined && now !== undefined && before < 0 && now >= 0)
      toast('Вышли в плюс! 🎉');
    else toast('Записано ✓');
  }

  async function handleDelete(id: string) {
    setPreset(null);
    await writer.remove(id);
    toast('Удалено');
  }

  async function handleTransfer({ id, ...body }: TransferResult) {
    setPreset(null);
    try {
      await accountActions.putTransfer.mutateAsync({ id, ...body });
      toast('Перевод записан 🔁');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Не получилось');
    }
  }

  async function handleDeleteTransfer(id: string) {
    setPreset(null);
    await accountActions.deleteTransfer.mutateAsync(id);
    toast('Перевод удалён');
  }

  const api: ShellApi = {
    budgetId,
    budget,
    budgets,
    canEdit,
    openEntry: (p = { mode: 'new' }) =>
      setPreset(p.mode === 'edit' && p.tx.transferId ? { mode: 'transfer', tx: p.tx } : p),
    toast,
    deleteTx: (tx) =>
      void (tx.transferId ? handleDeleteTransfer(tx.transferId) : handleDelete(tx.id)),
  };

  return (
    <ShellContext.Provider value={api}>
      <div className="app">
        <Outlet />
      </div>
      <nav className="nav">
        <Tab to="/" icon="🏠" label="Главная" />
        <Tab to="/plan" icon="📋" label="План" />
        <button
          disabled={!canEdit}
          style={canEdit ? undefined : { opacity: 0.4 }}
          className="fab"
          aria-label="Добавить операцию"
          onClick={() => setPreset({ mode: 'new' })}
        >
          +
        </button>
        <Tab to="/operations" icon="🧾" label="Операции" />
        <Tab to="/more" icon="☰" label="Ещё" />
      </nav>
      {preset?.mode === 'transfer' && accounts.data && (
        <TransferSheet
          accounts={accounts.data}
          edit={preset.tx}
          toAccountId={preset.toAccountId}
          onClose={() => setPreset(null)}
          onSave={handleTransfer}
          onDelete={handleDeleteTransfer}
        />
      )}
      {preset && preset.mode !== 'transfer' && catalog.data && (
        <EntrySheet
          catalog={catalog.data}
          rules={rules.data}
          summary={summary.data}
          preset={preset}
          onClose={() => setPreset(null)}
          onSave={handleSave}
          onDelete={handleDelete}
          onTransfer={() => setPreset({ mode: 'transfer' })}
        />
      )}
      {toastText && (
        <div className="toast" role="status">
          {toastText}
        </div>
      )}
    </ShellContext.Provider>
  );
}

function Tab({ to, icon, label }: { to: string; icon: string; label: string }): ReactNode {
  return (
    <NavLink to={to} end>
      <span>{icon}</span>
      {label}
    </NavLink>
  );
}
