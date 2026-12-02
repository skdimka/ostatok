/** Первое правило, чьё слово встречается в тексте (длинные — точнее, проверяем первыми). */
export function matchRule<T extends { pattern: string }>(
  rules: readonly T[],
  text: string,
): T | undefined {
  const t = text.toLowerCase();
  if (!t.trim()) return undefined;
  return [...rules]
    .sort((a, b) => b.pattern.length - a.pattern.length)
    .find((r) => t.includes(r.pattern));
}
