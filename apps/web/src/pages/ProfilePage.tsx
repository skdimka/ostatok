import type { MeResponse } from '@ostatok/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '../api/client';
import { keys, useAuth, useUpdateBudget } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { applyTheme, getTheme, THEMES } from '../lib/theme';

export function ProfilePage({
  name,
  email,
  timezone,
}: {
  name: string | null;
  email: string;
  timezone: string;
}) {
  const { budgetId, toast, budget } = useShell();
  const { logout } = useAuth();
  const qc = useQueryClient();
  const updateBudget = useUpdateBudget(budgetId);
  const [theme, setTheme] = useState(getTheme);
  const [draftName, setDraftName] = useState(name ?? '');
  const [deleting, setDeleting] = useState(false);
  const [changing, setChanging] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '' });
  const [pwError, setPwError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  async function saveName() {
    const n = draftName.trim();
    if (!n || n === name) return;
    const me = await api<MeResponse>('/me', { method: 'PATCH', body: { name: n } });
    qc.setQueryData(keys.me, me);
    toast('Имя сохранено');
  }

  async function changePassword() {
    setPwError(null);
    try {
      await api('/me/password', { method: 'POST', body: pw });
      setPw({ current: '', next: '' });
      setChanging(false);
      toast('Пароль изменён 🔑');
    } catch (e) {
      setPwError(
        e instanceof ApiError ? (e.body.issues?.[0]?.message ?? e.message) : 'Не получилось',
      );
    }
  }

  async function deleteAccount() {
    setError(null);
    try {
      await api('/me', { method: 'DELETE', body: { password } });
      qc.clear();
      qc.setQueryData(keys.me, null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не получилось');
    }
  }

  return (
    <>
      <BackTitle>Профиль</BackTitle>

      <section className="sec">
        <label className="field">
          <span>Имя</span>
          <input
            className="input"
            value={draftName}
            maxLength={60}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={() => void saveName()}
          />
        </label>
        <label className="field">
          <span>Email (вход)</span>
          <input className="input" value={email} disabled />
        </label>
        <div className="field">
          <span>Тема</span>
          <div className="themes">
            {THEMES.map((t) => (
              <button
                key={t.id}
                className={t.id === theme ? 'on' : ''}
                style={{ background: t.color }}
                aria-label={t.name}
                onClick={() => {
                  applyTheme(t.id);
                  setTheme(t.id);
                }}
              />
            ))}
          </div>
        </div>
        <div className="field">
          <span>Валюта бюджета «{budget.name}»</span>
          <div className="chips" style={{ margin: 0 }}>
            {(
              [
                ['RUB', '₽ RUB'],
                ['KZT', '₸ KZT'],
                ['USD', '$ USD'],
                ['EUR', '€ EUR'],
              ] as const
            ).map(([code, label]) => (
              <button
                key={code}
                className={`chip${budget.currency === code ? ' on' : ''}`}
                disabled={budget.role !== 'owner'}
                onClick={() =>
                  updateBudget
                    .mutateAsync({ currency: code })
                    .then(() => qc.invalidateQueries({ queryKey: keys.me }))
                }
              >
                {label}
              </button>
            ))}
          </div>
          <p className="muted" style={{ fontSize: 12, margin: '6px 4px 0' }}>
            Только как показывать суммы — курсы не пересчитываем
          </p>
        </div>
        <div className="field">
          <span>Часовой пояс — когда начинается «сегодня»</span>
          <div className="row card" style={{ padding: '10px 14px' }}>
            <span>{timezone.replace('_', ' ')}</span>
            {timezone !== deviceTz && (
              <button
                className="link"
                onClick={() =>
                  updateBudget
                    .mutateAsync({ timezone: deviceTz })
                    .then(() => toast(`Пояс: ${deviceTz}`))
                }
              >
                как на телефоне ({deviceTz})
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>Напоминания</span>
          <span>после установки на телефон</span>
        </div>
        <div className="list" style={{ opacity: 0.6 }}>
          {[
            ['✍️', 'Записать траты', 'каждый день в 21:00'],
            ['⚖️', 'Закрыть период и сверить', 'в день ЗП'],
            ['🔔', 'Скоро платёж по плану', 'за 2 дня'],
          ].map(([icon, title, sub]) => (
            <div key={title} className="li">
              <span className="ico">{icon}</span>
              <span className="t">
                {title}
                <small>{sub}</small>
              </span>
              <span className="muted" style={{ fontSize: 12 }}>
                скоро
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>Данные</span>
        </div>
        <div className="list">
          <a
            className="li"
            href={`/api/budgets/${budgetId}/export`}
            download="ostatok-operations.csv"
            style={{ textDecoration: 'none' }}
          >
            <span className="ico">📤</span>
            <span className="t">
              Экспорт операций в CSV
              <small>открывается в Excel и Google Таблицах</small>
            </span>
            <span className="muted">›</span>
          </a>
          <a
            className="li"
            href={`/api/budgets/${budgetId}/export?kind=plans`}
            download="ostatok-plans.csv"
            style={{ textDecoration: 'none' }}
          >
            <span className="ico">📋</span>
            <span className="t">
              Экспорт планов в CSV
              <small>все периоды</small>
            </span>
            <span className="muted">›</span>
          </a>
          <button className="li" onClick={() => setChanging(!changing)}>
            <span className="ico">🔑</span>
            <span className="t">
              Сменить пароль
              <small>другие устройства выйдут из аккаунта</small>
            </span>
          </button>
          {changing && (
            <form
              style={{ padding: '0 14px 14px' }}
              onSubmit={(e) => {
                e.preventDefault();
                void changePassword();
              }}
            >
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                placeholder="Текущий пароль"
                value={pw.current}
                onChange={(e) => setPw({ ...pw, current: e.target.value })}
              />
              <input
                className="input"
                style={{ marginTop: 8 }}
                type="password"
                autoComplete="new-password"
                placeholder="Новый пароль, от 8 символов"
                value={pw.next}
                onChange={(e) => setPw({ ...pw, next: e.target.value })}
              />
              {pwError && <p className="error">{pwError}</p>}
              <button
                className="btn"
                style={{ marginTop: 10 }}
                disabled={!pw.current || pw.next.length < 8}
              >
                Сохранить пароль
              </button>
            </form>
          )}
          <button className="li" onClick={() => logout.mutate()}>
            <span className="ico">🚪</span>
            <span className="t">Выйти</span>
          </button>
          <button className="li" onClick={() => setDeleting(!deleting)}>
            <span className="ico">🗑</span>
            <span className="t" style={{ color: 'var(--minus-d)' }}>
              Удалить аккаунт
              <small>безвозвратно, вместе с личным бюджетом</small>
            </span>
          </button>
        </div>
        {deleting && (
          <div className="card" style={{ marginTop: 12 }}>
            <p style={{ margin: '0 0 10px', fontSize: 14 }}>
              Удалятся все операции, планы и счета личного бюджета. Сначала можно скачать экспорт
              выше. Для подтверждения введи пароль:
            </p>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {error && <p className="error">{error}</p>}
            <button
              className="btn"
              style={{
                marginTop: 12,
                background: 'var(--minus)',
                boxShadow: '0 4px 0 var(--minus-d)',
              }}
              disabled={!password}
              onClick={() => void deleteAccount()}
            >
              Удалить навсегда
            </button>
          </div>
        )}
      </section>
    </>
  );
}
