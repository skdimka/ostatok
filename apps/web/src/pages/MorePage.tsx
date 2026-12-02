import { Link } from 'react-router';
import { useAccounts, useCatalog, useSchedule } from '../api/hooks';
import { useShell } from '../components/Shell';

/** Меню «Ещё»: всё, что не на главных вкладках. */
export function MorePage() {
  const { budgetId } = useShell();
  const accounts = useAccounts(budgetId);
  const catalog = useCatalog(budgetId);
  const schedule = useSchedule(budgetId);
  const v = schedule.data?.versions.at(-1)?.schedule;
  const periods = !v
    ? 'график дохода'
    : v.kind === 'semiMonthly'
      ? `2 ЗП: ${v.day1} и ${v.day2}`
      : v.kind === 'monthly'
        ? `1 ЗП: ${v.day1}-го`
        : 'календарный месяц';
  const activeAccounts = accounts.data?.filter((a) => !a.archived).length;

  const items: [string, string, string, string][] = [
    ['👤', 'Профиль', 'имя, тема, часовой пояс, данные', '/profile'],
    ['📊', 'План и факт', 'где в этом периоде перерасход', '/period'],
    ['🎯', 'Цели', 'копилки, цели и долги', '/goals'],
    ['📈', 'Отчёты', 'месяц, квартал, год — графики и таблица', '/reports'],
    ['📊', 'Аналитика', 'подсказки и привычки', '/analytics'],
    ['📅', 'Периоды', periods, '/periods'],
    [
      '💳',
      'Счета',
      activeAccounts ? `${activeAccounts} · переводы и сверка` : 'переводы и сверка',
      '/accounts',
    ],
    [
      '🗂',
      'Категории и статьи',
      catalog.data ? `${catalog.data.categories.length} категорий · правила` : 'и правила',
      '/categories',
    ],
    ['🔁', 'Шаблоны плана', 'план заполняется сам', '/templates'],
    ['📥', 'Импорт', 'выписки банков', '/import'],
    ['📗', 'Google Таблица', 'операции — строками в вашу таблицу', '/sheet-sync'],
    ['🧩', 'Разобрать операции', 'переводы и траты из выписок без категорий', '/sort'],
    ['💑', 'Общий бюджет', 'участники и доступ', '/shared'],
    ['🏁', 'Закрыть период', 'итоги, сверка, перенос', '/close'],
  ];

  return (
    <>
      <div className="title">Ещё</div>
      <section className="sec">
        <div className="list">
          {items.map(([icon, title, sub, to]) => (
            <Link key={to} to={to} className="li" style={{ textDecoration: 'none' }}>
              <span className="ico">{icon}</span>
              <span className="t">
                {title}
                <small>{sub}</small>
              </span>
              <span className="muted">›</span>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
