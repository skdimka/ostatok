import { describe, expect, it } from 'vitest';
import { decodeCsv, groupKey, parseCsv, parseStatement, rulePattern } from './statements';
import { findCombo } from './statements.service';

const TBANK = [
  '"Дата операции";"Дата платежа";"Номер карты";"Статус";"Сумма операции";"Валюта операции";"Сумма платежа";"Валюта платежа";"Кэшбэк";"Категория";"MCC";"Описание";"Бонусы (включая кэшбэк)"',
  '"30.11.2026 14:05:00";"30.11.2026";"*1111";"OK";"-280,00";"RUB";"-280,00";"RUB";"";"Супермаркеты";"5411";"Ярче";"2,00"',
  '"29.11.2026 10:00:00";"29.11.2026";"*1111";"FAILED";"-1000,00";"RUB";"-1000,00";"RUB";"";"";"";"OZON";"0,00"',
  '"28.11.2026 09:00:00";"28.11.2026";"*9923";"OK";"45000,00";"RUB";"45000,00";"RUB";"";"Пополнения";"";"Зарплата; аванс";"0,00"',
].join('\r\n');

describe('parseCsv', () => {
  it('кавычки, «;» внутри кавычек, двойные кавычки', () => {
    expect(parseCsv('a;b\n"x;y";"он сказал ""да"""')).toEqual([
      ['a', 'b'],
      ['x;y', 'он сказал "да"'],
    ]);
  });
});

describe('parseStatement', () => {
  it('Т-Банк: суммы в копейках, карта, отклонённые пропущены', () => {
    const r = parseStatement(TBANK);
    expect(r.format).toBe('tbank');
    expect(r.skipped).toBe(1);
    expect(r.lines).toEqual([
      { date: '2026-11-30', amount: -28_000, description: 'Ярче', cardTail: '1111' },
      { date: '2026-11-28', amount: 4_500_000, description: 'Зарплата; аванс', cardTail: '9923' },
    ]);
  });

  it('Т-Банк в windows-1251 декодируется', () => {
    expect(decodeCsv(Buffer.from('Ярче', 'utf-8'))).toBe('Ярче');
    // «Ярче» в cp1251: DF F0 F7 E5
    expect(decodeCsv(Buffer.from([0xdf, 0xf0, 0xf7, 0xe5]))).toBe('Ярче');
  });

  it('любой CSV с колонками «Дата», «Сумма», «Описание»', () => {
    const r = parseStatement('Дата,Сумма,Назначение платежа\n2026-11-30,-390.00,МТС\nитого,,');
    expect(r).toEqual({
      format: 'generic',
      skipped: 1,
      lines: [{ date: '2026-11-30', amount: -39_000, description: 'МТС', cardTail: null }],
    });
  });

  it('без колонок даты и суммы — понятная ошибка', () => {
    expect(() => parseStatement('a;b\n1;2')).toThrow('Не нашёл колонки');
  });
});

describe('findCombo', () => {
  it('сумма двух или трёх строк', () => {
    expect(findCombo([-14_904, -68_797, -50_000], -83_701)).toEqual([0, 1]);
    expect(findCombo([-81_500, -76_000, -14_500], -172_000)).toEqual([0, 1, 2]);
    expect(findCombo([-100, -200], -999)).toBeNull();
  });
});

describe('groupKey', () => {
  it('один магазин в разных городах — одна группа; договор и телефон — отдельно', () => {
    expect(groupKey('Оплата в YARCHE Tomsk RUS')).toBe('оплата в yarche');
    expect(groupKey('Оплата в YARCHE Zonalnaya Sta RUS')).toBe('оплата в yarche');
    expect(groupKey('Оплата в SBER*5411*SAMOKAT SANKT-PETERBU RUS')).toBe('оплата в samokat');
    expect(groupKey('Оплата в YANDEX*4121*GO Moskva RUS')).toBe('оплата в yandex go');
    expect(groupKey('AIA*SAMOKAT MOSCOW RU')).toBe('оплата в samokat');
    expect(groupKey('Пополнение. Bank VTB (PAO) g. Tomsk RUS')).toBe('пополнение bank vtb');
    expect(groupKey('Оплата в YANDEX*5411*SPLITFOOD g. Moskva RUS')).toBe(
      'оплата в yandex splitfood',
    );
    expect(groupKey('Внутренний перевод на договор 4000000001')).toBe('договор 4000000001');
    expect(groupKey('Внешний перевод по номеру телефона +79528950525')).toBe(
      'внешний перевод по номеру телефона +79528950525',
    );
  });
});

describe('rulePattern', () => {
  it('бренд для оплат, начало описания для остального', () => {
    expect(rulePattern('Оплата в YARCHE Tomsk RUS')).toBe('yarche');
    expect(rulePattern('Оплата в SBER*5411*SAMOKAT SANKT-PETERBU RUS')).toBe('samokat');
    expect(rulePattern('Оплата в YANDEX*5411*SPLITFOOD g. Moskva RUS')).toBe('splitfood');
    expect(rulePattern('Оплата в YANDEX*4121*GO Moskva RUS')).toBeNull();
    expect(rulePattern('Оплата услуг mBank.MTS')).toBe('оплата услуг mbank.mts');
  });
});
