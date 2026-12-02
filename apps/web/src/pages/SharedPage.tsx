import type { InviteDto, MemberDto } from '@ostatok/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError } from '../api/client';
import { keys, useMembers } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { setActiveBudget } from '../lib/activeBudget';

const ROLE = { owner: '👑 владелец', editor: '✏️ редактор', viewer: '👀 просмотр' } as const;

/** Общий бюджет: создать, пригласить партнёра, участники и роли. */
export function SharedPage() {
  const { budget, budgets } = useShell();
  if (budget.kind === 'shared') return <SharedMembers />;
  const shared = budgets.filter((b) => b.kind === 'shared');
  return <SharedIntro shared={shared} />;
}

function SharedIntro({ shared }: { shared: { id: string; name: string }[] }) {
  const { toast } = useShell();
  const qc = useQueryClient();
  const [name, setName] = useState('Мы');
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    try {
      const { id } = await api<{ id: string }>('/budgets', { method: 'POST', body: { name } });
      await qc.invalidateQueries({ queryKey: keys.me });
      setActiveBudget(id);
      toast('Общий бюджет создан 💑');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Не получилось');
      setBusy(false);
    }
  }

  return (
    <>
      <BackTitle>Общий бюджет</BackTitle>
      {shared.length > 0 && (
        <section className="sec">
          <div className="sec-h">
            <span>Твои общие бюджеты</span>
          </div>
          <div className="list">
            {shared.map((b) => (
              <button key={b.id} className="li" onClick={() => setActiveBudget(b.id)}>
                <span className="ico">💑</span>
                <span className="t">
                  {b.name}
                  <small>открыть</small>
                </span>
                <span className="muted">›</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="card hero center">
        <div className="mascot" style={{ margin: '0 auto 10px' }}>
          💑
        </div>
        <div style={{ fontSize: 18, fontWeight: 900 }}>Копите вместе</div>
        <p className="muted" style={{ fontSize: 14, margin: '6px 0 14px' }}>
          Отдельный бюджет на двоих: общий план, копилки и желания. Личные траты остаются личными.
        </p>
        <input
          className="input"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          aria-label="Название общего бюджета"
        />
        <button
          className="btn"
          style={{ marginTop: 12 }}
          disabled={!name.trim() || busy}
          onClick={() => void create()}
        >
          Создать общий бюджет
        </button>
      </section>
      <WhatPartnerSees />
    </>
  );
}

function SharedMembers() {
  const { budgetId, budget, toast } = useShell();
  const qc = useQueryClient();
  const members = useMembers(budgetId);
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [link, setLink] = useState<string | null>(null);
  const isOwner = budget.role === 'owner';

  async function invite() {
    const inv = await api<InviteDto>(`/budgets/${budgetId}/invites`, {
      method: 'POST',
      body: { role },
    });
    const url = `${location.origin}/invite/${inv.token}`;
    setLink(url);
    try {
      if (navigator.share) await navigator.share({ title: `«${budget.name}» в Остатке`, url });
      else {
        await navigator.clipboard.writeText(url);
        toast('Ссылка скопирована');
      }
    } catch {
      // Отменили «поделиться» — ссылка всё равно на экране
    }
  }

  async function change(m: MemberDto, path: string, method: 'PATCH' | 'DELETE', body?: unknown) {
    try {
      await api(`/budgets/${budgetId}/members/${m.userId}${path}`, { method, body });
      await qc.invalidateQueries({ queryKey: ['budgets', budgetId, 'members'] });
      if (m.isYou && method === 'DELETE') {
        await qc.invalidateQueries({ queryKey: keys.me });
        toast('Ты вышел из общего бюджета');
      }
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Не получилось');
    }
  }

  return (
    <>
      <BackTitle>{budget.name}</BackTitle>
      <section className="sec">
        <div className="sec-h">
          <span>Участники</span>
        </div>
        <div className="list">
          {members.data?.map((m) => (
            <div key={m.userId} className="li">
              <span className="ico">🦔</span>
              <span className="t">
                {m.name ?? m.email}
                {m.isYou && ' (ты)'}
                <small>{ROLE[m.role]}</small>
              </span>
              {isOwner && !m.isYou && (
                <span style={{ display: 'flex', gap: 6 }}>
                  <button
                    className="chip"
                    style={{ padding: '4px 8px', fontSize: 12 }}
                    onClick={() =>
                      void change(m, '', 'PATCH', {
                        role: m.role === 'viewer' ? 'editor' : 'viewer',
                      })
                    }
                  >
                    {m.role === 'viewer' ? 'дать править' : 'только смотреть'}
                  </button>
                  <button
                    className="link"
                    aria-label="Убрать"
                    onClick={() => void change(m, '', 'DELETE')}
                  >
                    ✕
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      </section>

      {isOwner && (
        <section className="sec">
          <div className="field">
            <span>Роль приглашённого</span>
            <div className="chips" style={{ margin: 0 }}>
              <button
                className={`chip${role === 'editor' ? ' on' : ''}`}
                onClick={() => setRole('editor')}
              >
                ✏️ Редактор
              </button>
              <button
                className={`chip${role === 'viewer' ? ' on' : ''}`}
                onClick={() => setRole('viewer')}
              >
                👀 Только просмотр
              </button>
            </div>
          </div>
          <button className="btn" onClick={() => void invite()}>
            ➕ Пригласить
          </button>
          {link && (
            <div className="card" style={{ marginTop: 12, fontSize: 13, wordBreak: 'break-all' }}>
              {link}
              <p className="muted" style={{ margin: '6px 0 0' }}>
                Ссылка одноразовая, действует 7 дней
              </p>
            </div>
          )}
        </section>
      )}

      <WhatPartnerSees />

      <section className="sec">
        {members.data?.find((m) => m.isYou) && (
          <button
            className="btn danger"
            onClick={() => {
              const me = members.data!.find((m) => m.isYou)!;
              void change(me, '', 'DELETE').then(() => setActiveBudget(''));
            }}
          >
            Выйти из общего бюджета
          </button>
        )}
      </section>
    </>
  );
}

function WhatPartnerSees() {
  return (
    <>
      <section className="sec">
        <div className="sec-h">
          <span>Что видно партнёру</span>
        </div>
        <div className="list">
          {[
            ['✅', 'Общие цели и копилки', 'кто сколько внёс'],
            ['✅', 'Желания', 'цена, приоритет, голоса'],
            ['✅', 'Общий план и операции', 'крупные траты вдвоём'],
            ['🔒', 'Ваш личный бюджет', 'никогда не виден'],
          ].map(([icon, title, sub]) => (
            <div key={title} className="li">
              <span className="ico">{icon}</span>
              <span className="t">
                {title}
                <small>{sub}</small>
              </span>
            </div>
          ))}
        </div>
      </section>
      <p className="muted" style={{ fontSize: 12, margin: '8px 20px 0' }}>
        Взнос в общий бюджет — это расход «Совместное» в личном и доход «Взносы» в общем.
      </p>
    </>
  );
}
