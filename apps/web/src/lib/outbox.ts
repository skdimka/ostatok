import type { TransactionInput } from '@ostatok/shared';
import { api, ApiError } from '../api/client';

/**
 * Офлайн-очередь операций. Каждая запись — PUT с id от клиента, поэтому
 * повторная отправка безопасна: сервер не создаст дубль.
 */
export type OutboxItem =
  | { kind: 'put'; budgetId: string; id: string; body: TransactionInput; queuedAt: number }
  | { kind: 'delete'; budgetId: string; id: string; queuedAt: number };

const KEY = 'ostatok.outbox';
const listeners = new Set<() => void>();

export function readOutbox(): OutboxItem[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as OutboxItem[];
  } catch {
    return [];
  }
}

function write(items: OutboxItem[]) {
  localStorage.setItem(KEY, JSON.stringify(items));
  listeners.forEach((l) => l());
}

export function subscribeOutbox(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function enqueue(item: OutboxItem) {
  // Новое действие с той же операцией заменяет старое.
  write([...readOutbox().filter((i) => i.id !== item.id), item]);
}

let flushing: Promise<{ sent: number; rejected: string[] }> | null = null;

/**
 * Отправить очередь по порядку. Сеть недоступна — оставляем и пробуем позже.
 * Сервер отверг (4xx) — убираем, чтобы не застрять навсегда, и сообщаем.
 */
export function flushOutbox(): Promise<{ sent: number; rejected: string[] }> {
  flushing ??= (async () => {
    let sent = 0;
    const rejected: string[] = [];
    // Читаем очередь заново на каждом шаге: пока шла отправка, могли добавить новое.
    let item: OutboxItem | undefined;
    while ((item = readOutbox()[0])) {
      try {
        if (item.kind === 'put') {
          await api(`/budgets/${item.budgetId}/transactions/${item.id}`, {
            method: 'PUT',
            body: item.body,
          });
        } else {
          await api(`/budgets/${item.budgetId}/transactions/${item.id}`, { method: 'DELETE' });
        }
        sent++;
      } catch (e) {
        const permanent =
          e instanceof ApiError &&
          e.status >= 400 &&
          e.status < 500 &&
          e.status !== 401 &&
          e.status !== 429;
        if (!permanent) break;
        // 404 на удаление — уже удалено.
        if (!(item.kind === 'delete' && e instanceof ApiError && e.status === 404)) {
          rejected.push(e instanceof Error ? e.message : String(e));
        }
      }
      const done = item;
      write(readOutbox().filter((i) => !(i.id === done.id && i.queuedAt === done.queuedAt)));
    }
    return { sent, rejected };
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}
