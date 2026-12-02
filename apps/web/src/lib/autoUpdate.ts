/**
 * Автообновление PWA: при возврате в приложение (и раз в 10 минут) сверяем
 * скрипт сборки на сервере с текущим. Новая версия — тихая перезагрузка,
 * но не посреди ввода: если открыта шторка, ждём следующего раза.
 */
const FLAG = 'ostatok-updated';

function currentBuild(): string | null {
  const s = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return s ? new URL(s.src).pathname : null;
}

async function check() {
  const mine = currentBuild();
  if (!mine || !navigator.onLine) return;
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text();
    const latest = /src="(\/assets\/index-[^"]+\.js)"/.exec(html)?.[1];
    if (!latest || latest === mine) return;
    if (document.querySelector('.sheet, input:focus, textarea:focus')) return;
    sessionStorage.setItem(FLAG, '1');
    location.reload();
  } catch {
    // нет сети — попробуем в следующий раз
  }
}

/** Возвращает true, если приложение только что обновилось (для тоста). */
export function installAutoUpdate(): { justUpdated: boolean; stop: () => void } {
  const justUpdated = sessionStorage.getItem(FLAG) === '1';
  sessionStorage.removeItem(FLAG);
  const onVisible = () => {
    if (document.visibilityState === 'visible') void check();
  };
  document.addEventListener('visibilitychange', onVisible);
  const id = window.setInterval(() => void check(), 10 * 60_000);
  return {
    justUpdated,
    stop: () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(id);
    },
  };
}
