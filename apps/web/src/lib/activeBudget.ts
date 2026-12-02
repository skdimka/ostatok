import { useSyncExternalStore } from 'react';

/** Какой бюджет открыт: личный или общий. Живёт в localStorage, переживает перезагрузку. */
const KEY = 'ostatok.budget';
const listeners = new Set<() => void>();

export function setActiveBudget(id: string) {
  localStorage.setItem(KEY, id);
  listeners.forEach((l) => l());
}

export function useActiveBudgetId(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => localStorage.getItem(KEY),
  );
}

/** Приглашение, открытое до входа: примем его сразу после логина. */
const INVITE = 'ostatok.pendingInvite';
export const pendingInvite = {
  get: () => sessionStorage.getItem(INVITE),
  set: (token: string) => sessionStorage.setItem(INVITE, token),
  clear: () => sessionStorage.removeItem(INVITE),
};
