export interface Line {
  categoryId: string;
  plan: number;
  fact: number;
}

/**
 * План и факт по категориям: статьи внутри категории взаимно гасятся
 * (перерасход по «линзам» покрывается недотратой по «мази»), а категории — нет.
 */
export function byCategory<T extends Line>(
  lines: readonly T[],
): { categoryId: string; plan: number; fact: number }[] {
  const m = new Map<string, { categoryId: string; plan: number; fact: number }>();
  for (const l of lines) {
    const c = m.get(l.categoryId) ?? { categoryId: l.categoryId, plan: 0, fact: 0 };
    c.plan += l.plan;
    c.fact += l.fact;
    m.set(l.categoryId, c);
  }
  return [...m.values()];
}

/**
 * Неоплаченное по строкам, но не больше неоплаченного по категории:
 * строки идут по порядку, остаток категории раздаётся до исчерпания.
 */
export function unpaidLines<T extends Line>(lines: readonly T[]): (T & { left: number })[] {
  const catLeft = new Map(
    byCategory(lines).map((c) => [c.categoryId, Math.max(c.plan - c.fact, 0)]),
  );
  const out: (T & { left: number })[] = [];
  for (const l of lines) {
    const budget = catLeft.get(l.categoryId) ?? 0;
    const left = Math.min(Math.max(l.plan - l.fact, 0), budget);
    if (left <= 0) continue;
    catLeft.set(l.categoryId, budget - left);
    out.push({ ...l, left });
  }
  return out;
}
