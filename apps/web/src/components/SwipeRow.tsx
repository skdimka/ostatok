import { useEffect, useRef, useState, type ReactNode } from 'react';

const OPEN = 152; // ширина кнопок под строкой
let closeOthers: (() => void) | null = null;

/**
 * Строка списка со свайпом влево: под ней «Изменить» и «Удалить».
 * Открыта одна строка за раз; тап по открытой строке — закрыть.
 */
export function SwipeRow({
  children,
  onEdit,
  onDelete,
}: {
  children: (props: { onClickCapture: (e: React.MouseEvent) => void }) => ReactNode;
  onEdit: () => void;
  onDelete?: () => void;
}) {
  const [shift, setShift] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number; base: number; locked: 'h' | 'v' | null } | null>(
    null,
  );
  const close = () => setShift(0);

  useEffect(
    () => () => {
      if (closeOthers === close) closeOthers = null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <div
      className="swipe-row"
      onTouchStart={(e) => {
        const t = e.touches[0]!;
        start.current = { x: t.clientX, y: t.clientY, base: shift, locked: null };
      }}
      onTouchMove={(e) => {
        const s = start.current;
        if (!s) return;
        const t = e.touches[0]!;
        const dx = t.clientX - s.x;
        const dy = t.clientY - s.y;
        if (!s.locked && (Math.abs(dx) > 8 || Math.abs(dy) > 8))
          s.locked = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
        if (s.locked !== 'h') return;
        setDragging(true);
        setShift(Math.min(0, Math.max(-OPEN - 30, s.base + dx)));
      }}
      onTouchEnd={() => {
        const s = start.current;
        start.current = null;
        setDragging(false);
        if (!s || s.locked !== 'h') return;
        const open = shift < -OPEN / 2;
        setShift(open ? -OPEN : 0);
        if (open) {
          if (closeOthers && closeOthers !== close) closeOthers();
          closeOthers = close;
        }
      }}
    >
      <div className="swipe-actions" aria-hidden={shift === 0}>
        <button
          className="swipe-edit"
          onClick={() => {
            close();
            onEdit();
          }}
        >
          Изменить
        </button>
        {onDelete && (
          <button
            className="swipe-del"
            onClick={() => {
              close();
              onDelete();
            }}
          >
            Удалить
          </button>
        )}
      </div>
      <div
        className="swipe-front"
        style={{
          transform: `translateX(${shift}px)`,
          transition: dragging ? 'none' : 'transform 0.2s',
        }}
      >
        {children({
          // Открытая строка: тап закрывает, а не открывает редактирование
          onClickCapture: (e) => {
            if (shift !== 0) {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          },
        })}
      </div>
    </div>
  );
}
