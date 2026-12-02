const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', '⌫'];

/**
 * Ввод суммы с цифровой клавиатуры приложения: «1234,5».
 * fresh — сумма только что открыта: первая цифра заменяет её, а не дописывает.
 */
export function pressKey(a: string, k: string, fresh = false): string {
  // Стереть всегда убирает одну цифру; цифра/запятая сразу после открытия — новая сумма
  if (fresh && k !== '⌫') return k === ',' ? '0,' : k;
  if (k === '⌫') return a.slice(0, -1);
  if (k === ',') return a.includes(',') ? a : (a || '0') + ',';
  if (a.includes(',') && a.split(',')[1]!.length >= 2) return a;
  if (a.replace(',', '').length >= 9) return a;
  return (a === '0' ? '' : a) + k;
}

/** Копейки → строка для клавиатуры: 127236 → «1272,36». */
export function keypadValue(kopecks: number): string {
  const rub = Math.floor(kopecks / 100);
  const kop = kopecks % 100;
  return kop ? `${rub},${String(kop).padStart(2, '0')}` : String(rub);
}

export function Keypad({ onPress }: { onPress: (k: string) => void }) {
  return (
    <div className="keys">
      {KEYS.map((k) => (
        <button key={k} onClick={() => onPress(k)} aria-label={k === '⌫' ? 'Стереть' : k}>
          {k}
        </button>
      ))}
    </div>
  );
}
