import type { CategoriesResponse } from '@ostatok/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../api/client';
import { useCategories, useCategoryEdit } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';
import { plural } from '../lib/format';

type Category = CategoriesResponse['categories'][number];
const ICONS = [
  '🏠',
  '💳',
  '📱',
  '🛒',
  '🚗',
  '💊',
  '🛍',
  '🎉',
  '🎁',
  '🐷',
  '📦',
  '🐱',
  '📈',
  '💝',
  '👫',
  '🤲',
  '🧾',
  '✈️',
  '📚',
  '👶',
];

export function CategoriesPage() {
  const { budgetId, toast } = useShell();
  const categories = useCategories(budgetId);
  const edit = useCategoryEdit(budgetId);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const run = (method: string, path: string, body?: unknown) =>
    edit
      .mutateAsync({ method, path, body })
      .catch((e: unknown) => toast(e instanceof ApiError ? e.message : 'Не получилось'));

  if (!categories.data) return <div className="empty">🦔 Загружаю…</div>;
  const active = categories.data.categories.filter((c) => !c.archived);
  const archived = categories.data.categories.filter((c) => c.archived);

  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= active.length) return;
    const ids = active.map((c) => c.id);
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void run('PUT', '/categories/order', { ids });
  };

  return (
    <>
      <BackTitle>Категории и статьи</BackTitle>
      <p className="muted" style={{ fontSize: 13, margin: '8px 20px 0' }}>
        Порядок = порядок оплаты на главной. Статьи необязательны.
      </p>

      <section className="sec">
        <div className="sec-h">
          <span>Расходы</span>
        </div>
        <div className="list">
          {active.map((c, i) => (
            <div key={c.id}>
              <div className="li">
                <span style={{ display: 'flex', flexDirection: 'column' }}>
                  <button className="arrow" aria-label="Выше" onClick={() => move(i, -1)}>
                    ▲
                  </button>
                  <button className="arrow" aria-label="Ниже" onClick={() => move(i, 1)}>
                    ▼
                  </button>
                </span>
                <span className="ico">{c.icon ?? '•'}</span>
                <button
                  className="t"
                  style={{
                    border: 0,
                    background: 'none',
                    font: 'inherit',
                    textAlign: 'left',
                    cursor: 'pointer',
                    color: 'inherit',
                    padding: 0,
                  }}
                  onClick={() => setOpen(open === c.id ? null : c.id)}
                >
                  {c.name}
                  {c.carryOver && <span className="tag">↩ перенос</span>}
                  <small>
                    {c.articles.filter((a) => !a.archived).length
                      ? `${c.articles.filter((a) => !a.archived).length} ${plural(c.articles.filter((a) => !a.archived).length, ['статья', 'статьи', 'статей'])} ${open === c.id ? '▴' : '▾'}`
                      : `без статей ${open === c.id ? '▴' : '▾'}`}
                  </small>
                </button>
              </div>
              {open === c.id && <CategoryDetails c={c} run={run} />}
            </div>
          ))}
        </div>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>Доходы</span>
        </div>
        <div className="list">
          {categories.data.incomeTypes
            .filter((t) => !t.archived)
            .map((t) => (
              <div key={t.id} className="li" style={{ flexWrap: 'wrap' }}>
                <span className="ico">{t.earning ? '💼' : '⏳'}</span>
                <span className="t">
                  {t.name}
                  <small>
                    {!t.earning
                      ? 'временные деньги — не доход: считаются, только когда пришли'
                      : t.guaranteed
                        ? 'гарантированный — «ожидается»'
                        : 'переменный — план как цель'}
                  </small>
                </span>
                <div className="seg" style={{ width: '100%', marginTop: 8 }}>
                  {(
                    [
                      ['ожидается', { guaranteed: true, earning: true }],
                      ['цель', { guaranteed: false, earning: true }],
                      ['временные', { guaranteed: false, earning: false }],
                    ] as const
                  ).map(([label, v]) => (
                    <button
                      key={label}
                      className={
                        t.earning === v.earning && (!v.earning || t.guaranteed === v.guaranteed)
                          ? 'on'
                          : ''
                      }
                      onClick={() => void run('PATCH', `/income-types/${t.id}`, v)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
        </div>
      </section>

      <section className="sec">
        {adding ? (
          <NewCategory
            onCancel={() => setAdding(false)}
            onSave={(body) => run('POST', '/categories', body).then(() => setAdding(false))}
          />
        ) : (
          <button className="btn ghost" onClick={() => setAdding(true)}>
            + Категория
          </button>
        )}
        <Link className="btn ghost" to="/rules" style={{ marginTop: 12 }}>
          ⚡ Правила автокатегорий
        </Link>
      </section>

      {archived.length > 0 && (
        <section className="sec">
          <div className="sec-h">
            <span>В архиве</span>
          </div>
          <div className="list">
            {archived.map((c) => (
              <div key={c.id} className="li">
                <span className="ico">{c.icon ?? '•'}</span>
                <span className="t muted">{c.name}</span>
                <button
                  className="link"
                  onClick={() => void run('PATCH', `/categories/${c.id}`, { archived: false })}
                >
                  вернуть
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function CategoryDetails({
  c,
  run,
}: {
  c: Category;
  run: (method: string, path: string, body?: unknown) => Promise<unknown>;
}) {
  const [name, setName] = useState(c.name);
  const [article, setArticle] = useState('');
  const articles = c.articles.filter((a) => !a.archived);

  return (
    <div style={{ padding: '4px 14px 14px 64px', borderTop: '2px dashed var(--line)' }}>
      <input
        className="input"
        style={{ marginTop: 8 }}
        value={name}
        maxLength={60}
        aria-label="Название категории"
        onChange={(e) => setName(e.target.value)}
        onBlur={() =>
          name.trim() && name !== c.name && void run('PATCH', `/categories/${c.id}`, { name })
        }
      />
      <div className="chips">
        {ICONS.map((i) => (
          <button
            key={i}
            className={`chip${c.icon === i ? ' on' : ''}`}
            style={{ padding: '4px 7px' }}
            onClick={() => void run('PATCH', `/categories/${c.id}`, { icon: i })}
          >
            {i}
          </button>
        ))}
      </div>
      <div className="chips">
        {articles.map((a) => (
          <span key={a.id} className="chip">
            {a.name}{' '}
            <button
              className="link"
              style={{ padding: 0 }}
              aria-label={`Убрать статью ${a.name}`}
              onClick={() => void run('PATCH', `/articles/${a.id}`, { archived: true })}
            >
              ✕
            </button>
          </span>
        ))}
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (article.trim())
            void run('POST', `/categories/${c.id}/articles`, { name: article }).then(() =>
              setArticle(''),
            );
        }}
      >
        <input
          className="input"
          placeholder="Новая статья"
          value={article}
          maxLength={60}
          onChange={(e) => setArticle(e.target.value)}
        />
        <button
          className="chip"
          type="submit"
          style={{ color: 'var(--accent-d)', whiteSpace: 'nowrap' }}
        >
          + статья
        </button>
      </form>
      <div className="row" style={{ padding: '10px 0 4px' }}>
        <span style={{ fontSize: 14 }}>
          Переносить неоплаченное
          <small className="muted" style={{ display: 'block', fontSize: 12 }}>
            для обязательных платежей
          </small>
        </span>
        <button
          className={`chip${c.carryOver ? ' on' : ''}`}
          onClick={() => void run('PATCH', `/categories/${c.id}`, { carryOver: !c.carryOver })}
        >
          {c.carryOver ? '● вкл' : 'выкл'}
        </button>
      </div>
      <button
        className="link"
        style={{ padding: 0, fontSize: 13 }}
        onClick={() => void run('PATCH', `/categories/${c.id}`, { archived: true })}
      >
        В архив — история сохранится
      </button>
    </div>
  );
}

function NewCategory({
  onSave,
  onCancel,
}: {
  onSave: (body: { name: string; icon: string; carryOver: boolean }) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('📦');
  const [carryOver, setCarryOver] = useState(false);
  return (
    <div className="card">
      <input
        className="input"
        placeholder="Название, например «Кошка»"
        autoFocus
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="chips">
        {ICONS.map((i) => (
          <button
            key={i}
            className={`chip${icon === i ? ' on' : ''}`}
            style={{ padding: '4px 7px' }}
            onClick={() => setIcon(i)}
          >
            {i}
          </button>
        ))}
      </div>
      <label className="ck" style={{ borderTop: 0 }}>
        <input type="checkbox" checked={carryOver} onChange={() => setCarryOver(!carryOver)} />
        <span className="t">
          Обязательный платёж
          <small>неоплаченное переносится в следующий период</small>
        </span>
      </label>
      <div className="actions" style={{ margin: '8px 0 0' }}>
        <button className="btn ghost" onClick={onCancel}>
          Отмена
        </button>
        <button
          className="btn"
          disabled={!name.trim()}
          onClick={() => void onSave({ name: name.trim(), icon, carryOver })}
        >
          Добавить
        </button>
      </div>
    </div>
  );
}
