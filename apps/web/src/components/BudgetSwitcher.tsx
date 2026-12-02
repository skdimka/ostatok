import { useState } from 'react';
import { useNavigate } from 'react-router';
import { setActiveBudget } from '../lib/activeBudget';
import { useShell } from './Shell';

const ROLE = { owner: 'владелец', editor: 'редактор', viewer: 'просмотр' } as const;

/** «Личный ▾» на главной: переключение между личным и общими бюджетами. */
export function BudgetSwitcher() {
  const { budget, budgets } = useShell();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button className="pill" onClick={() => setOpen(true)} aria-haspopup="dialog">
        {budget.kind === 'shared' ? '💑 ' : ''}
        {budget.name} ▾
      </button>
      {open && (
        <>
          <div className="veil" onClick={() => setOpen(false)} />
          <div className="sheet" role="dialog" aria-label="Бюджеты">
            <button className="sheet-x" onClick={() => setOpen(false)} aria-label="Закрыть">
              ✕
            </button>
            <div className="grab" />
            <h3 style={{ margin: '4px 0 12px', fontWeight: 900 }}>Бюджеты</h3>
            <div className="list">
              {budgets
                .filter((b) => b.onboarded)
                .map((b) => (
                  <button
                    key={b.id}
                    className="li"
                    onClick={() => {
                      setActiveBudget(b.id);
                      setOpen(false);
                      navigate('/');
                    }}
                  >
                    <span className="ico">{b.kind === 'shared' ? '💑' : '🦔'}</span>
                    <span className="t">
                      {b.name}
                      <small>
                        {b.kind === 'shared'
                          ? `общий · ${ROLE[b.role]}`
                          : 'личный — видишь только ты'}
                      </small>
                    </span>
                    {b.id === budget.id && <span style={{ color: 'var(--accent)' }}>●</span>}
                  </button>
                ))}
            </div>
            <button
              className="btn ghost"
              style={{ marginTop: 14 }}
              onClick={() => {
                setOpen(false);
                navigate('/shared');
              }}
            >
              💑 Общий бюджет
            </button>
          </div>
        </>
      )}
    </>
  );
}
