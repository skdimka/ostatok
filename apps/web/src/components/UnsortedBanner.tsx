import { Link } from 'react-router';
import { useUnsorted } from '../api/hooks';
import { formatRub, plural } from '../lib/format';
import { useShell } from './Shell';

/** «Учтено не всё»: есть операции из выписок без категорий — отчёты и остаток неточные. */
export function UnsortedBanner({ where }: { where: 'home' | 'report' }) {
  const { budgetId } = useShell();
  const u = useUnsorted(budgetId).data;
  if (!u?.count) return null;
  return (
    <div className="note warn" role="status">
      <span style={{ fontSize: 22 }}>⚠️</span>
      <span style={{ flex: 1 }}>
        {where === 'report' ? 'Учтено не всё: ' : ''}
        {u.count} {plural(u.count, ['операция', 'операции', 'операций'])} на {formatRub(u.total)}{' '}
        {plural(u.count, ['ждёт', 'ждут', 'ждут'])} разбора
        <small className="muted" style={{ display: 'block', fontSize: 12 }}>
          {where === 'report'
            ? 'назначь категории и переводы — тогда отчёт будет точным'
            : 'переводы и траты из выписок без категорий'}
        </small>
      </span>
      <Link
        className="btn"
        style={{ width: 'auto', padding: '10px 14px', fontSize: 13, textDecoration: 'none' }}
        to="/sort"
      >
        Разобрать
      </Link>
    </div>
  );
}
