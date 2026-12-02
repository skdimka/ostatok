/** Ошибка API с телом ответа (для 400 — список полей). */
type ErrorBody = { message?: string | string[]; issues?: { path: string; message: string }[] };

export class ApiError extends Error {
  readonly status: number;
  readonly body: ErrorBody;

  constructor(status: number, body: ErrorBody) {
    super(
      Array.isArray(body.message) ? body.message.join(', ') : (body.message ?? `HTTP ${status}`),
    );
    this.status = status;
    this.body = body;
  }

  /** Сообщение для поля формы. */
  field(path: string): string | undefined {
    return this.body.issues?.find((i) => i.path === path)?.message;
  }
}

let refreshing: Promise<boolean> | null = null;

/** Один refresh на все параллельные запросы, получившие 401. */
function refreshOnce(): Promise<boolean> {
  refreshing ??= fetch('/api/auth/refresh', { method: 'POST' })
    .then((r) => r.ok)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const doFetch = () =>
    fetch(`/api${path}`, {
      method: init.method ?? 'GET',
      // FormData (файлы) браузер отправит сам, с границей multipart.
      headers:
        init.body === undefined || init.body instanceof FormData
          ? undefined
          : { 'Content-Type': 'application/json' },
      body:
        init.body === undefined || init.body instanceof FormData
          ? init.body
          : JSON.stringify(init.body),
    });

  let res = await doFetch();
  if (res.status === 401 && !path.startsWith('/auth/') && (await refreshOnce())) {
    res = await doFetch();
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}
