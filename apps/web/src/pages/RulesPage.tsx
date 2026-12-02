import { useState } from 'react';
import { ApiError } from '../api/client';
import { useCatalog, useRuleActions, useRules } from '../api/hooks';
import { BackTitle } from '../components/BackTitle';
import { useShell } from '../components/Shell';

/** Правила автокатегорий: слово в комментарии → категория и статья. */
export function RulesPage() {
  const { budgetId, toast } = useShell();
  const rules = useRules(budgetId);
  const catalog = useCatalog(budgetId);
  const { save, remove } = useRuleActions(budgetId);
  const [pattern, setPattern] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [articleId, setArticleId] = useState<string | null>(null);

  const name = (c: string, a: string | null) => {
    const cat = catalog.data?.categories.find((x) => x.id === c);
    const art = cat?.articles.find((x) => x.id === a);
    return cat ? (art && art.name !== cat.name ? `${cat.name} · ${art.name}` : cat.name) : '—';
  };
  const cat = catalog.data?.categories.find((c) => c.id === categoryId);

  async function add() {
    if (!categoryId) return;
    try {
      await save.mutateAsync({ pattern, categoryId, articleId });
      setPattern('');
      toast('Правило сохранено ⚡');
    } catch (e) {
      toast(e instanceof ApiError ? (e.body.issues?.[0]?.message ?? e.message) : 'Не получилось');
    }
  }

  return (
    <>
      <BackTitle to="/categories">Правила автокатегорий</BackTitle>
      <p className="muted" style={{ fontSize: 13, margin: '8px 20px 0' }}>
        Если в комментарии встречается слово — категория подставится сама. Правило можно создать
        прямо в быстром вводе галочкой «запомнить».
      </p>

      <section className="sec">
        <div className="sec-h">
          <span>Правила</span>
        </div>
        <div className="list">
          {rules.data?.length ? (
            rules.data.map((r) => (
              <div key={r.id} className="li">
                <span className="ico">⚡</span>
                <span className="t">
                  «{r.pattern}»<small>→ {name(r.categoryId, r.articleId)}</small>
                </span>
                <button
                  className="link"
                  aria-label={`Удалить правило ${r.pattern}`}
                  onClick={() => remove.mutate(r.id)}
                >
                  ✕
                </button>
              </div>
            ))
          ) : (
            <div className="empty">Пока нет правил</div>
          )}
        </div>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span>Новое правило</span>
        </div>
        <div className="card">
          <input
            className="input"
            placeholder="Слово: «ярче», «яндекс про»"
            value={pattern}
            maxLength={60}
            onChange={(e) => setPattern(e.target.value)}
          />
          <div className="chips scroll">
            {catalog.data?.categories.map((c) => (
              <button
                key={c.id}
                className={`chip${c.id === categoryId ? ' on' : ''}`}
                onClick={() => {
                  setCategoryId(c.id);
                  setArticleId(null);
                }}
              >
                {c.icon} {c.name}
              </button>
            ))}
          </div>
          {cat && cat.articles.length > 0 && (
            <div className="chips scroll">
              {cat.articles.map((a) => (
                <button
                  key={a.id}
                  className={`chip${a.id === articleId ? ' on' : ''}`}
                  onClick={() => setArticleId(a.id === articleId ? null : a.id)}
                >
                  {a.name}
                </button>
              ))}
            </div>
          )}
          <button
            className="btn"
            disabled={pattern.trim().length < 2 || !categoryId || save.isPending}
            onClick={() => void add()}
          >
            Сохранить
          </button>
        </div>
      </section>
    </>
  );
}
