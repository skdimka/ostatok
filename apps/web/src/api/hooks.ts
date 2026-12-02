import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import type {
  AccountDto,
  CatalogResponse,
  CategoriesResponse,
  ClosePeriodInput,
  ClosePreview,
  CreateAccountInput,
  GoalDto,
  GoalInput,
  ReconcileInput,
  ReconcileResult,
  ResolveUnsortedInput,
  RuleDto,
  RuleInput,
  TransferInput,
  UpdateAccountInput,
  UpdateBudgetInput,
  UnsortedResponse,
  UpdateWishInput,
  WishDto,
  WishInput,
  LoginInput,
  MemberDto,
  MeResponse,
  OnboardingInput,
  PlanResponse,
  PutPlanInput,
  RegisterInput,
  ScheduleResponse,
  SummaryResponse,
  TemplateDto,
  TemplateInput,
  TransactionDto,
  TransactionInput,
} from '@ostatok/shared';
import { enqueue, flushOutbox, readOutbox, subscribeOutbox } from '../lib/outbox';
import { api, ApiError } from './client';

export const keys = {
  me: ['me'] as const,
  schedule: (budgetId: string) => ['budgets', budgetId, 'schedule'] as const,
};

/** null — не вошёл. */
export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return await api<MeResponse>('/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}

export function useAuth() {
  const qc = useQueryClient();
  const onSuccess = (me: MeResponse) => qc.setQueryData(keys.me, me);
  return {
    login: useMutation({
      mutationFn: (body: LoginInput) => api<MeResponse>('/auth/login', { method: 'POST', body }),
      onSuccess,
    }),
    register: useMutation({
      mutationFn: (body: RegisterInput) =>
        api<MeResponse>('/auth/register', { method: 'POST', body }),
      onSuccess,
    }),
    logout: useMutation({
      mutationFn: () => api<void>('/auth/logout', { method: 'POST' }),
      onSuccess: () => {
        qc.clear();
        qc.setQueryData(keys.me, null);
      },
    }),
  };
}

export function useSchedule(budgetId: string) {
  return useQuery({
    queryKey: keys.schedule(budgetId),
    queryFn: () => api<ScheduleResponse>(`/budgets/${budgetId}/schedule`),
  });
}

export function useOnboarding(budgetId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: OnboardingInput) =>
      api<ScheduleResponse>(`/budgets/${budgetId}/onboarding`, { method: 'POST', body }),
    onSuccess: (schedule) => {
      qc.setQueryData(keys.schedule(budgetId), schedule);
      return qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}

// ─── План, сводка, операции ────────────────────────────────────────────────

export const budgetKeys = {
  all: (budgetId: string) => ['budgets', budgetId] as const,
  catalog: (budgetId: string) => ['budgets', budgetId, 'catalog'] as const,
  summary: (budgetId: string, key: string) => ['budgets', budgetId, 'summary', key] as const,
  plan: (budgetId: string, key: string) => ['budgets', budgetId, 'plan', key] as const,
  transactions: (budgetId: string, from: string, to: string) =>
    ['budgets', budgetId, 'transactions', from, to] as const,
};

export function useCatalog(budgetId: string) {
  return useQuery({
    queryKey: budgetKeys.catalog(budgetId),
    queryFn: () => api<CatalogResponse>(`/budgets/${budgetId}/catalog`),
    staleTime: 5 * 60_000,
  });
}

export function useSummary(budgetId: string, key: string) {
  return useQuery({
    queryKey: budgetKeys.summary(budgetId, key),
    queryFn: () => api<SummaryResponse>(`/budgets/${budgetId}/periods/${key}/summary`),
  });
}

export function usePlan(budgetId: string, key: string) {
  return useQuery({
    queryKey: budgetKeys.plan(budgetId, key),
    queryFn: () => api<PlanResponse>(`/budgets/${budgetId}/periods/${key}/plan`),
  });
}

/** После изменений плана или операций — пересчитать сводки и списки. */
function useInvalidateBudget(budgetId: string) {
  const qc = useQueryClient();
  return () =>
    qc.invalidateQueries({
      predicate: (q) =>
        q.queryKey[0] === 'budgets' && q.queryKey[1] === budgetId && q.queryKey[2] !== 'catalog',
    });
}

export function useSavePlan(budgetId: string, key: string) {
  const invalidate = useInvalidateBudget(budgetId);
  return useMutation({
    mutationFn: (body: PutPlanInput) =>
      api<PlanResponse>(`/budgets/${budgetId}/periods/${key}/plan`, { method: 'PUT', body }),
    onSuccess: invalidate,
  });
}

export function useCopyPrevious(budgetId: string, key: string) {
  const invalidate = useInvalidateBudget(budgetId);
  return useMutation({
    mutationFn: (from?: string) =>
      api<PlanResponse>(
        `/budgets/${budgetId}/periods/${key}/plan/copy-previous${from ? `?from=${from}` : ''}`,
        { method: 'POST' },
      ),
    onSuccess: invalidate,
  });
}

export function useTransactions(
  budgetId: string,
  from: string | undefined,
  to: string | undefined,
) {
  return useQuery({
    queryKey: budgetKeys.transactions(budgetId, from ?? '', to ?? ''),
    queryFn: () => api<TransactionDto[]>(`/budgets/${budgetId}/transactions?from=${from}&to=${to}`),
    enabled: Boolean(from && to),
  });
}

/** Запись и удаление операций — через офлайн-очередь. */
export function useTransactionWriter(budgetId: string) {
  const invalidate = useInvalidateBudget(budgetId);
  const send = async () => {
    const result = await flushOutbox();
    await invalidate();
    return result;
  };
  return {
    save: (id: string, body: TransactionInput) => {
      enqueue({ kind: 'put', budgetId, id, body, queuedAt: Date.now() });
      return send();
    },
    remove: (id: string) => {
      enqueue({ kind: 'delete', budgetId, id, queuedAt: Date.now() });
      return send();
    },
    flush: send,
  };
}

/** Сколько операций ждут отправки. */
export function useOutboxSize() {
  return useSyncExternalStore(subscribeOutbox, () => readOutbox().length);
}

// ─── Счета, переводы, закрытие ─────────────────────────────────────────────

export function useAccounts(budgetId: string) {
  return useQuery({
    queryKey: ['budgets', budgetId, 'accounts'] as const,
    queryFn: () => api<AccountDto[]>(`/budgets/${budgetId}/accounts`),
  });
}

/** Мутации счетов и переводов: после них пересчитываем всё, кроме справочников. */
export function useAccountActions(budgetId: string) {
  const invalidate = useInvalidateBudget(budgetId);
  const qc = useQueryClient();
  const after = async () => {
    await invalidate();
    // В каталоге тоже есть счета (для выбора в быстром вводе).
    await qc.invalidateQueries({ queryKey: budgetKeys.catalog(budgetId) });
  };
  const base = `/budgets/${budgetId}`;
  return {
    create: useMutation({
      mutationFn: (body: CreateAccountInput) =>
        api<AccountDto>(`${base}/accounts`, { method: 'POST', body }),
      onSuccess: after,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: UpdateAccountInput & { id: string }) =>
        api<AccountDto>(`${base}/accounts/${id}`, { method: 'PATCH', body }),
      onSuccess: after,
    }),
    putTransfer: useMutation({
      mutationFn: ({ id, ...body }: TransferInput & { id: string }) =>
        api(`${base}/transfers/${id}`, { method: 'PUT', body }),
      onSuccess: after,
    }),
    deleteTransfer: useMutation({
      mutationFn: (id: string) => api(`${base}/transfers/${id}`, { method: 'DELETE' }),
      onSuccess: after,
    }),
    reconcile: useMutation({
      mutationFn: ({ accountId, ...body }: ReconcileInput & { accountId: string }) =>
        api<ReconcileResult>(`${base}/accounts/${accountId}/reconciliations`, {
          method: 'POST',
          body,
        }),
      onSuccess: after,
    }),
  };
}

export function useClosePreview(budgetId: string, key: string) {
  return useQuery({
    queryKey: ['budgets', budgetId, 'close', key] as const,
    queryFn: () => api<ClosePreview>(`/budgets/${budgetId}/periods/${key}/close`),
  });
}

export function useClosePeriod(budgetId: string, key: string) {
  const invalidate = useInvalidateBudget(budgetId);
  return useMutation({
    mutationFn: (body: ClosePeriodInput) =>
      api<ClosePreview>(`/budgets/${budgetId}/periods/${key}/close`, { method: 'POST', body }),
    onSuccess: invalidate,
  });
}

export function useUpdateBudget(budgetId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateBudgetInput) =>
      api<{ timezone: string; today: string }>(`/budgets/${budgetId}`, { method: 'PATCH', body }),
    // «Сегодня» могло смениться — пересчитать всё
    onSuccess: () => qc.invalidateQueries(),
  });
}

// ─── Цели ──────────────────────────────────────────────────────────────────

export function useGoals(budgetId: string) {
  return useQuery({
    queryKey: ['budgets', budgetId, 'goals'] as const,
    queryFn: () => api<GoalDto[]>(`/budgets/${budgetId}/goals`),
  });
}

export function useGoalActions(budgetId: string) {
  const invalidate = useInvalidateBudget(budgetId);
  const base = `/budgets/${budgetId}/goals`;
  return {
    save: useMutation({
      mutationFn: ({ id, ...body }: GoalInput & { id?: string }) =>
        id
          ? api<GoalDto>(`${base}/${id}`, { method: 'PUT', body })
          : api<GoalDto>(base, { method: 'POST', body }),
      onSuccess: invalidate,
    }),
    archive: useMutation({
      mutationFn: (id: string) => api(`${base}/${id}`, { method: 'DELETE' }),
      onSuccess: invalidate,
    }),
  };
}

// ─── Категории и правила ───────────────────────────────────────────────────

export function useCategories(budgetId: string) {
  return useQuery({
    queryKey: ['budgets', budgetId, 'categories'] as const,
    queryFn: () => api<CategoriesResponse>(`/budgets/${budgetId}/categories`),
  });
}

/** Любая правка категорий: ответ — свежий список; каталог и сводки пересчитать. */
export function useCategoryEdit(budgetId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method, path, body }: { method: string; path: string; body?: unknown }) =>
      api<CategoriesResponse>(`/budgets/${budgetId}${path}`, { method, body }),
    onSuccess: (data) => {
      qc.setQueryData(['budgets', budgetId, 'categories'], data);
      return qc.invalidateQueries({
        predicate: (q) =>
          q.queryKey[0] === 'budgets' &&
          q.queryKey[1] === budgetId &&
          q.queryKey[2] !== 'categories',
      });
    },
  });
}

export function useRules(budgetId: string) {
  return useQuery({
    queryKey: ['budgets', budgetId, 'rules'] as const,
    queryFn: () => api<RuleDto[]>(`/budgets/${budgetId}/rules`),
    staleTime: 5 * 60_000,
  });
}

export function useRuleActions(budgetId: string) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['budgets', budgetId, 'rules'] });
  return {
    save: useMutation({
      mutationFn: (body: RuleInput) =>
        api<RuleDto>(`/budgets/${budgetId}/rules`, { method: 'PUT', body }),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/budgets/${budgetId}/rules/${id}`, { method: 'DELETE' }),
      onSuccess: refresh,
    }),
  };
}

// ─── Шаблоны плана ─────────────────────────────────────────────────────────

export function useTemplates(budgetId: string) {
  return useQuery({
    queryKey: ['budgets', budgetId, 'templates'] as const,
    queryFn: () => api<TemplateDto[]>(`/budgets/${budgetId}/templates`),
  });
}

export function useTemplateActions(budgetId: string) {
  const qc = useQueryClient();
  const base = `/budgets/${budgetId}`;
  const set = (data: TemplateDto[]) => qc.setQueryData(['budgets', budgetId, 'templates'], data);
  const invalidate = useInvalidateBudget(budgetId);
  return {
    save: useMutation({
      mutationFn: ({ id, ...body }: TemplateInput & { id?: string }) =>
        id
          ? api<TemplateDto[]>(`${base}/templates/${id}`, { method: 'PUT', body })
          : api<TemplateDto[]>(`${base}/templates`, { method: 'POST', body }),
      onSuccess: set,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`${base}/templates/${id}`, { method: 'DELETE' }),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['budgets', budgetId, 'templates'] }),
    }),
    applyTo: useMutation({
      mutationFn: (key: string) =>
        api<PlanResponse>(`${base}/periods/${key}/plan/apply-templates`, { method: 'POST' }),
      onSuccess: invalidate,
    }),
  };
}

// ─── Общий бюджет ──────────────────────────────────────────────────────────

export function useMembers(budgetId: string, enabled = true) {
  return useQuery({
    queryKey: ['budgets', budgetId, 'members'] as const,
    queryFn: () => api<MemberDto[]>(`/budgets/${budgetId}/members`),
    enabled,
  });
}

export function useWishes(budgetId: string | undefined) {
  return useQuery({
    queryKey: ['budgets', budgetId, 'wishes'] as const,
    queryFn: () => api<WishDto[]>(`/budgets/${budgetId}/wishes`),
    enabled: Boolean(budgetId),
  });
}

export function useWishActions(budgetId: string | undefined) {
  const qc = useQueryClient();
  const base = `/budgets/${budgetId}/wishes`;
  const set = (data: WishDto[]) => qc.setQueryData(['budgets', budgetId, 'wishes'], data);
  return {
    add: useMutation({
      mutationFn: (body: WishInput) => api<WishDto[]>(base, { method: 'POST', body }),
      onSuccess: set,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: UpdateWishInput & { id: string }) =>
        api<WishDto[]>(`${base}/${id}`, { method: 'PATCH', body }),
      onSuccess: set,
    }),
    vote: useMutation({
      mutationFn: (id: string) => api<WishDto[]>(`${base}/${id}/vote`, { method: 'POST' }),
      onSuccess: set,
    }),
  };
}

// ─── «Не разобрано» ────────────────────────────────────────────────────────

export function useUnsorted(budgetId: string) {
  return useQuery({
    queryKey: ['budgets', budgetId, 'unsorted'] as const,
    queryFn: () => api<UnsortedResponse>(`/budgets/${budgetId}/unsorted`),
  });
}

export function useResolveUnsorted(budgetId: string) {
  const invalidate = useInvalidateBudget(budgetId);
  return useMutation({
    mutationFn: (body: ResolveUnsortedInput) =>
      api<{ resolved: number }>(`/budgets/${budgetId}/unsorted/resolve`, { method: 'POST', body }),
    onSuccess: invalidate,
  });
}
