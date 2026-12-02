import type { SheetSyncInput, SheetSyncStatus } from '@ostatok/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '../api/client';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';

const when = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Выгрузка операций в свою Google Таблицу (листы «Расходы» и «Доходы»). */
export function SheetSyncPage() {
  const { budgetId, toast } = useShell();
  const qc = useQueryClient();
  const key = ['budgets', budgetId, 'sheet-sync'] as const;
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<SheetSyncStatus>(`/budgets/${budgetId}/sheet-sync`),
    refetchInterval: 15_000,
  });
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (body: SheetSyncInput) =>
      api<SheetSyncStatus>(`/budgets/${budgetId}/sheet-sync`, { method: 'PUT', body }),
    onSuccess: (d) => qc.setQueryData(key, d),
  });
  const test = useMutation({
    mutationFn: () =>
      api<SheetSyncStatus>(`/budgets/${budgetId}/sheet-sync/test`, { method: 'POST' }),
    onSuccess: (d) => qc.setQueryData(key, d),
  });

  const s = q.data;
  if (!s) return <div className="empty">🦔 Загружаю…</div>;
  const value = url ?? s.url ?? '';
  // Включить можно только после удачной проверки этого же адреса
  const checked = Boolean(s.lastOkAt && !s.lastError && s.url && s.url === value.trim());

  const message = (e: unknown) =>
    e instanceof ApiError ? (e.body.issues?.[0]?.message ?? e.message) : 'Нет связи с сервером';

  async function run(body: SheetSyncInput, done: string): Promise<boolean> {
    setError(null);
    try {
      await save.mutateAsync(body);
      toast(done);
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    }
  }

  async function check() {
    if (!(await run({ url: value.trim(), enabled: s!.enabled }, 'Адрес сохранён'))) return;
    try {
      const r = await test.mutateAsync();
      toast(r.lastError ? 'Таблица не ответила — см. ошибку выше' : 'Связь есть ✅');
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <>
      <BackTitle>Google Таблица</BackTitle>
      <p className="muted" style={{ fontSize: 14, margin: '8px var(--gx) 0' }}>
        Каждая трата и доход из приложения появится строкой на листах «Расходы» и «Доходы» вашей
        таблицы, правка и удаление — тоже. Переводы между счетами и неразобранное из выписок не
        выгружаются.
      </p>

      <section className="card" style={{ margin: '14px var(--gx) 0', padding: 16 }}>
        <b>Сейчас</b>
        <p className="num" style={{ margin: '6px 0 0', fontSize: 14 }}>
          {s.enabled ? '🟢 включено' : '⚪️ выключено'}
          {s.lastOkAt && ` · связь была ${when(s.lastOkAt)}`}
          {s.pending > 0 && ` · в очереди ${s.pending}`}
        </p>
        {s.lastError && (
          <p className="error" style={{ margin: '6px 0 0' }}>
            {s.lastError}
          </p>
        )}
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>1 · Скрипт в таблицу</span>
        </div>
        <p style={{ fontSize: 14, margin: '0 4px 10px' }}>
          Откройте таблицу на компьютере → <b>Расширения → Apps Script</b>. Слева у «Файлы» нажмите{' '}
          <b>＋ → Скрипт</b>, вставьте код в новый файл и сохраните (💾). Ваш прежний код в других
          файлах не трогайте — они не мешают друг другу.
        </p>
        <button
          className="btn ghost"
          onClick={() =>
            void navigator.clipboard
              .writeText(s.script)
              .then(() => toast('Код скопирован 📋'))
              .catch(() => toast('Не скопировалось — выделите код ниже'))
          }
        >
          📋 Скопировать код
        </button>
        <details style={{ marginTop: 8 }}>
          <summary>показать код</summary>
          <pre
            style={{
              fontSize: 11,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
              background: 'var(--card)',
              padding: 10,
              borderRadius: 12,
              userSelect: 'all',
            }}
          >
            {s.script}
          </pre>
        </details>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>2 · Опубликовать</span>
        </div>
        <ol style={{ fontSize: 14, margin: '0 4px', paddingLeft: 18, lineHeight: 1.5 }}>
          <li>
            <b>Начать развёртывание → Новое развёртывание</b>, тип — <b>Веб-приложение</b>.
          </li>
          <li>
            Запуск от имени — <b>«Я»</b>, у кого есть доступ — <b>«Все»</b>. Скрипт принимает только
            запросы с секретом из кода.
          </li>
          <li>
            <b>Развернуть</b> → разрешите доступ к таблице → скопируйте <b>URL веб-приложения</b>.
          </li>
        </ol>
        <p className="muted" style={{ fontSize: 12, margin: '8px 4px 0' }}>
          Обновили код?{' '}
          <b>Начать развёртывание → Управление развёртываниями → ✏️ → Версия: новая → Развернуть</b>
          . Адрес останется прежним.
        </p>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>3 · Подключить</span>
        </div>
        <input
          className="input"
          placeholder="https://script.google.com/macros/s/…/exec"
          value={value}
          onChange={(e) => setUrl(e.target.value)}
        />
        {error && <p className="error">{error}</p>}
        <div className="actions" style={{ margin: '10px 0 0' }}>
          <button
            className="btn ghost"
            disabled={!value || save.isPending || test.isPending}
            onClick={() => void check()}
          >
            {test.isPending ? 'Проверяю… до 30 с' : 'Проверить связь'}
          </button>
          {s.enabled ? (
            <button
              className="btn ghost"
              disabled={save.isPending}
              onClick={() => void run({ url: s.url, enabled: false }, 'Выгрузка выключена')}
            >
              Выключить
            </button>
          ) : (
            <button
              className="btn"
              disabled={!checked || save.isPending}
              onClick={() =>
                void run(
                  { url: value.trim(), enabled: true },
                  'Включено — новые операции поедут в таблицу',
                )
              }
            >
              Включить
            </button>
          )}
        </div>
        <p className="muted" style={{ fontSize: 12, margin: '10px 4px 0' }}>
          Выгружаются изменения после включения. Операции, которые уже были в таблице, при правке
          или удалении в приложении найдутся по дате, категории и сумме.
        </p>
      </section>
      <div style={{ height: 24 }} />
    </>
  );
}
