import type { ReactNode } from 'react';
import { Link } from 'react-router';

/** Заголовок подстраницы со стрелкой назад (по умолчанию — в «Ещё»). */
export function BackTitle({ children, to = '/more' }: { children: ReactNode; to?: string }) {
  return (
    <div className="title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <Link to={to} className="close" style={{ textDecoration: 'none' }} aria-label="Назад">
        ←
      </Link>
      {children}
    </div>
  );
}
