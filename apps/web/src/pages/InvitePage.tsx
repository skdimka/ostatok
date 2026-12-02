import type { InviteInfo } from '@ostatok/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../api/client';
import { keys } from '../api/hooks';
import { pendingInvite, setActiveBudget } from '../lib/activeBudget';

const ROLE = { owner: 'владелец', editor: 'редактор', viewer: 'только просмотр' } as const;

/** Ссылку открыли до входа: запомнить и отправить на логин. */
export function RememberInvite() {
  const { token } = useParams();
  if (token) pendingInvite.set(token);
  return <Navigate to="/login" replace />;
}

export function InvitePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const info = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api<InviteInfo>(`/invites/${token}`),
    retry: false,
  });

  const done = () => {
    pendingInvite.clear();
    navigate('/', { replace: true });
  };

  async function accept() {
    try {
      const { budgetId } = await api<{ budgetId: string }>(`/invites/${token}/accept`, {
        method: 'POST',
      });
      await qc.invalidateQueries({ queryKey: keys.me });
      setActiveBudget(budgetId);
      done();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Не получилось');
    }
  }

  return (
    <div className="screen center" style={{ justifyContent: 'center' }}>
      <div
        className="mascot"
        style={{ margin: '0 auto 16px', width: 96, height: 96, fontSize: 60 }}
      >
        💑
      </div>
      {info.isPending ? (
        <p className="muted">Проверяю приглашение…</p>
      ) : !info.data ? (
        <>
          <h2>Приглашение не найдено</h2>
          <button className="btn ghost" onClick={done}>
            На главную
          </button>
        </>
      ) : !info.data.valid ? (
        <>
          <h2>Ссылка больше не работает</h2>
          <p className="muted">Её уже использовали или прошло 7 дней. Попроси новую.</p>
          <button className="btn ghost" onClick={done}>
            На главную
          </button>
        </>
      ) : (
        <>
          <h2 style={{ margin: '0 0 8px' }}>
            {info.data.invitedBy} зовёт в «{info.data.budgetName}»
          </h2>
          <p className="muted" style={{ margin: '0 0 20px' }}>
            Роль: {ROLE[info.data.role]}. Твой личный бюджет останется только твоим.
          </p>
          {error && <p className="error">{error}</p>}
          <button className="btn" onClick={() => void accept()}>
            Присоединиться
          </button>
          <button className="link" style={{ marginTop: 10 }} onClick={done}>
            Не сейчас
          </button>
        </>
      )}
    </div>
  );
}
