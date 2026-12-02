/**
 * Свайпы для всего приложения (в PWA на iPhone системных жестов «назад» нет):
 * - шторка: потянуть вниз — закрыть (если она не прокручена);
 * - от левого края вправо — «назад» на экранах со стрелкой ←;
 * - влево/вправо по экрану с переключателем периодов — следующий/прошлый период.
 * Действия — нажатием на уже существующие кнопки, поэтому логика экранов не дублируется.
 */
const EDGE = 28; // px от левого края, откуда начинается «назад»
const SKIP = '.chips, .keys, input, textarea, select, .swipe-row, .bar, .pin, canvas, svg, .chart';

export function installGestures(): () => void {
  let x0 = 0;
  let y0 = 0;
  let t0 = 0;
  let mode: 'sheet' | 'back' | 'period' | null = null;
  let sheet: HTMLElement | null = null;
  let dy = 0;

  const start = (e: TouchEvent) => {
    if (e.touches.length !== 1) return (mode = null);
    const t = e.touches[0]!;
    const target = e.target as HTMLElement;
    x0 = t.clientX;
    y0 = t.clientY;
    t0 = Date.now();
    dy = 0;
    sheet = target.closest<HTMLElement>('.sheet');
    if (sheet) {
      // Тянем вниз — только если шторка прокручена в начало и это не клавиатура/чипы
      mode =
        sheet.scrollTop <= 0 && !target.closest('.keys, .chips, input, textarea') ? 'sheet' : null;
      return;
    }
    if (document.querySelector('.sheet')) return (mode = null);
    if (x0 < EDGE && document.querySelector('.title a.close')) return (mode = 'back');
    mode = document.querySelector('.periodbar') && !target.closest(SKIP) ? 'period' : null;
  };

  const move = (e: TouchEvent) => {
    if (mode !== 'sheet' || !sheet) return;
    const t = e.touches[0]!;
    dy = Math.max(0, t.clientY - y0);
    if (Math.abs(t.clientX - x0) > dy) return;
    sheet.style.transition = 'none';
    sheet.style.transform = `translate(-50%, ${dy}px)`;
  };

  const end = (e: TouchEvent) => {
    const t = e.changedTouches[0];
    if (!t || !mode) return;
    const dx = t.clientX - x0;
    const dyAll = t.clientY - y0;
    const fast = Date.now() - t0 < 300;
    if (mode === 'sheet' && sheet) {
      const s = sheet;
      if (dy > 110 || (fast && dy > 50)) {
        s.querySelector<HTMLButtonElement>('.sheet-x')?.click();
      } else {
        s.style.transition = 'transform 0.2s';
        s.style.transform = '';
      }
    } else if (mode === 'back') {
      if (dx > 70 && Math.abs(dyAll) < 60)
        document.querySelector<HTMLElement>('.title a.close')?.click();
    } else if (mode === 'period') {
      if (Math.abs(dx) > 80 && Math.abs(dyAll) < 45) {
        const label = dx > 0 ? 'Предыдущий период' : 'Следующий период';
        const btn = document.querySelector<HTMLButtonElement>(
          `.periodbar button[aria-label="${label}"]`,
        );
        if (btn && !btn.disabled) btn.click();
      }
    }
    mode = null;
    sheet = null;
  };

  document.addEventListener('touchstart', start, { passive: true });
  document.addEventListener('touchmove', move, { passive: true });
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', end, { passive: true });
  return () => {
    document.removeEventListener('touchstart', start);
    document.removeEventListener('touchmove', move);
    document.removeEventListener('touchend', end);
    document.removeEventListener('touchcancel', end);
  };
}
