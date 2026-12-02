import { describe, expect, it } from 'vitest';
import { streak } from './streak.js';

describe('streak', () => {
  const days = new Set(['2026-11-27', '2026-11-28', '2026-11-29']);

  it('сегодня ещё не записывал — серия от вчера', () => {
    expect(streak(days, '2026-11-30')).toBe(3);
  });

  it('записал сегодня — +1', () => {
    expect(streak(new Set([...days, '2026-11-30']), '2026-11-30')).toBe(4);
  });

  it('пропустил вчера — серия сгорела', () => {
    expect(streak(days, '2026-12-01')).toBe(0);
  });

  it('через границу месяца', () => {
    expect(streak(new Set(['2026-11-30', '2026-12-01']), '2026-12-01')).toBe(2);
  });
});
