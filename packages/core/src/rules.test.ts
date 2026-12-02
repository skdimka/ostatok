import { describe, expect, it } from 'vitest';
import { matchRule } from './rules.js';

describe('matchRule', () => {
  const rules = [
    { pattern: 'яндекс', id: 1 },
    { pattern: 'яндекс про', id: 2 },
  ];
  it('без учёта регистра; длинное слово точнее', () => {
    expect(matchRule(rules, 'Яндекс Про — смена')?.id).toBe(2);
    expect(matchRule(rules, 'ЯНДЕКС еда')?.id).toBe(1);
    expect(matchRule(rules, 'ярче')).toBeUndefined();
    expect(matchRule(rules, '   ')).toBeUndefined();
  });
});
