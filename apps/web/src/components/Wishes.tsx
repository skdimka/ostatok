import { useState } from 'react';
import { useWishActions, useWishes } from '../api/hooks';
import { formatRub, parseRub } from '../lib/format';

const PRIORITY = { 1: 'высокий', 2: 'средний', 3: 'когда-нибудь' } as const;

/** Желания общего бюджета: добавить, проголосовать, отметить купленным. */
export function Wishes({ budgetId, canEdit }: { budgetId: string; canEdit: boolean }) {
  const wishes = useWishes(budgetId);
  const actions = useWishActions(budgetId);
  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('');
  const [priority, setPriority] = useState<1 | 2 | 3>(2);

  const open = wishes.data?.filter((w) => w.status === 'open') ?? [];
  const done = wishes.data?.filter((w) => w.status !== 'open') ?? [];

  return (
    <section className="sec">
      <div className="sec-h">
        <span>Желания</span>
        <span>👍 голоса</span>
      </div>
      <div className="list">
        {open.length === 0 && <div className="empty">Добавьте то, что хотите купить вместе</div>}
        {open.map((w) => (
          <div key={w.id} className="li">
            <span className="ico">⭐</span>
            <span className="t">
              {w.title}
              <small>
                приоритет {PRIORITY[w.priority as 1 | 2 | 3]}
                {w.createdBy ? ` · ${w.createdBy}` : ''}
              </small>
            </span>
            {w.price !== null && <span className="v num">{formatRub(w.price)}</span>}
            <button
              className={`chip${w.votedByMe ? ' on' : ''}`}
              style={{ padding: '4px 8px', fontSize: 13 }}
              aria-pressed={w.votedByMe}
              onClick={() => actions.vote.mutate(w.id)}
            >
              👍 {w.votes}
            </button>
            {canEdit && (
              <button
                className="link"
                style={{ padding: 4 }}
                aria-label={`Купили: ${w.title}`}
                onClick={() => actions.update.mutate({ id: w.id, status: 'bought' })}
              >
                ✓
              </button>
            )}
          </div>
        ))}
      </div>
      {done.length > 0 && (
        <p className="muted" style={{ fontSize: 13, margin: '8px 4px 0' }}>
          Исполнено:{' '}
          {done
            .filter((w) => w.status === 'bought')
            .map((w) => w.title)
            .join(', ') || '—'}
        </p>
      )}
      {canEdit && (
        <form
          className="card"
          style={{ marginTop: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            actions.add.mutate(
              { title: title.trim(), price: price ? parseRub(price) : null, priority },
              {
                onSuccess: () => {
                  setTitle('');
                  setPrice('');
                },
              },
            );
          }}
        >
          <input
            className="input"
            placeholder="Желание: кофемашина"
            value={title}
            maxLength={80}
            onChange={(e) => setTitle(e.target.value)}
          />
          <div className="row" style={{ marginTop: 10 }}>
            <input
              className="input num"
              inputMode="decimal"
              placeholder="Цена"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </div>
          <div className="chips">
            {([1, 2, 3] as const).map((p) => (
              <button
                key={p}
                type="button"
                className={`chip${priority === p ? ' on' : ''}`}
                onClick={() => setPriority(p)}
              >
                {PRIORITY[p]}
              </button>
            ))}
          </div>
          <button className="btn" type="submit" disabled={!title.trim() || actions.add.isPending}>
            Добавить желание
          </button>
        </form>
      )}
    </section>
  );
}
