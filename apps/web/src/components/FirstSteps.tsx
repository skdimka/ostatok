import { useState } from 'react';
import { Link } from 'react-router';
import { useShell } from './Shell';

const KEY = 'ostatok.firstSteps.hidden';

/** «Первые шаги» на главной: пропадают, когда всё сделано или скрыты. */
export function FirstSteps({
  planned,
  recorded,
  savings,
  templates,
  q,
}: {
  planned: boolean;
  recorded: boolean;
  savings: boolean;
  templates: boolean;
  q: string;
}) {
  const { openEntry } = useShell();
  const [hidden, setHidden] = useState(() => localStorage.getItem(KEY) === '1');
  const steps = [
    { done: true, title: 'Настроить периоды', to: '/periods' },
    { done: planned, title: 'Составить план периода', to: `/plan${q}` },
    { done: recorded, title: 'Записать первую трату', action: () => openEntry() },
    { done: templates, title: 'Добавить шаблон «Квартира»', to: '/templates' },
    { done: savings, title: 'Завести счёт для подушки', to: '/accounts' },
  ];
  const done = steps.filter((s) => s.done).length;
  if (hidden || done === steps.length) return null;

  return (
    <section className="sec">
      <div className="sec-h">
        <span>🦔 Первые шаги</span>
        <b className="num">
          {done} / {steps.length}
        </b>
      </div>
      <div className="list">
        {steps.map((s) =>
          s.done ? (
            <div key={s.title} className="li muted">
              <span className="ico">✅</span>
              <span className="t" style={{ textDecoration: 'line-through' }}>
                {s.title}
              </span>
            </div>
          ) : s.to ? (
            <Link key={s.title} to={s.to} className="li" style={{ textDecoration: 'none' }}>
              <span className="ico">⭕</span>
              <span className="t">{s.title}</span>
              <span style={{ color: 'var(--accent)' }}>›</span>
            </Link>
          ) : (
            <button key={s.title} className="li" onClick={s.action}>
              <span className="ico">⭕</span>
              <span className="t">{s.title}</span>
              <span style={{ color: 'var(--accent)' }}>›</span>
            </button>
          ),
        )}
      </div>
      <button
        className="link"
        style={{ fontSize: 13 }}
        onClick={() => {
          localStorage.setItem(KEY, '1');
          setHidden(true);
        }}
      >
        скрыть
      </button>
    </section>
  );
}
