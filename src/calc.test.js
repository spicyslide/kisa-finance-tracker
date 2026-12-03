import { describe, it, expect } from 'vitest';
import {
  daysLeft, dailyLimit, spentByAccount, accountBalance, reconcileBase, toGel, convert,
  monthStats, fmt, parseAmount, parseCsv, addMonths, evalExpr, kpInput, kpPretty, kpFromNumber, kpHasOps,
} from './calc.js';

const d = (s) => new Date(`${s}T12:00:00`);
const acc = (id, base, extra = {}) => ({ id, balance_base: base, currency: 'GEL', kind: 'free', archived: false, ...extra });
const op = (account_id, amount, date, extra = {}) => ({
  account_id, amount, amount_account: amount, amount_gel: amount, date, category_id: 'c1', is_imported: false, ...extra,
});

describe('days left', () => {
  it('counts today', () => expect(daysLeft(d('2026-11-01'))).toBe(30));
  it('last day is 1', () => expect(daysLeft(d('2026-11-30'))).toBe(1));
  it('leap day', () => expect(daysLeft(d('2028-02-29'))).toBe(1));
});

describe('daily limit (spec section 5)', () => {
  const now = d('2026-11-01'); // 30 days left
  const rates = {};
  it('limit stays 100 after spending, available goes down', () => {
    const r = dailyLimit({ accounts: [acc('a', 3000)], ops: [op('a', 60, '2026-11-01')], rates, now });
    expect(r).toMatchObject({ total: 2940, limit: 100, available: 40, spentToday: 60 });
  });
  it('overspend gives negative available', () => {
    const r = dailyLimit({ accounts: [acc('a', 3000)], ops: [op('a', 110, '2026-11-01')], rates, now });
    expect(r.available).toBe(-10);
    expect(r.limit).toBe(100);
  });
  it('next day: 2890 / 29', () => {
    const r = dailyLimit({ accounts: [acc('a', 3000)], ops: [op('a', 110, '2026-11-01')], rates, now: d('2026-11-02') });
    expect(r.limit).toBe(99.66);
    expect(r.available).toBe(99.66);
  });
  it('spending exactly the limit keeps tomorrow the same; underspend raises it', () => {
    const t = d('2026-11-02');
    expect(dailyLimit({ accounts: [acc('a', 3000)], ops: [op('a', 100, '2026-11-01')], rates, now: t }).limit).toBe(100);
    expect(dailyLimit({ accounts: [acc('a', 3000)], ops: [op('a', 60, '2026-11-01')], rates, now: t }).limit).toBe(101.38);
  });
  it('reserve, archived accounts and imported history do not count', () => {
    const accounts = [acc('a', 3000), acc('credo', 500, { kind: 'reserve' }), acc('old', 900, { archived: true })];
    const ops = [op('credo', 70, '2026-11-01'), op('a', 999, '2026-11-01', { is_imported: true })];
    const r = dailyLimit({ accounts, ops, rates, now });
    expect(r).toMatchObject({ total: 3000, spentToday: 0, limit: 100 });
  });
  it('backdated expense spreads over remaining days', () => {
    const r = dailyLimit({ accounts: [acc('a', 3000)], ops: [op('a', 290, '2026-10-31')], rates, now });
    expect(r.limit).toBe(90.33);
    expect(r.available).toBe(90.33);
  });
  it('foreign-currency account counts in GEL', () => {
    const accounts = [acc('a', 2900), acc('am', 14500, { currency: 'AMD' })];
    const r = dailyLimit({ accounts, ops: [], rates: { AMD: 0.0069 }, now });
    expect(r.total).toBe(3000.05);
  });
});

describe('limit for the next days', () => {
  const now = d('2026-11-27'); // 4 days left
  it('matches the phone example: overspend lowers it', () => {
    const r = dailyLimit({ accounts: [acc('a', 472.92)], ops: [op('a', 230, '2026-11-27')], rates: {}, now });
    expect(r).toMatchObject({ limit: 118.23, available: -111.77, nextDays: 80.97 });
  });
  it('underspend raises it, exact spend keeps it', () => {
    const base = { accounts: [acc('a', 400)], rates: {}, now };
    expect(dailyLimit({ ...base, ops: [op('a', 40, '2026-11-27')] }).nextDays).toBe(120);
    expect(dailyLimit({ ...base, ops: [op('a', 100, '2026-11-27')] }).nextDays).toBe(100);
  });
  it('on the last day spreads over the whole next month', () => {
    const r = dailyLimit({ accounts: [acc('a', 3100)], ops: [], rates: {}, now: d('2026-11-30') });
    expect(r).toMatchObject({ nextDays: 100, nextMonth: true });
    const dec = dailyLimit({ accounts: [acc('a', 2800)], ops: [], rates: {}, now: d('2026-12-31') });
    expect(dec.nextDays).toBe(90.32); // January: 31 days
    const jan = dailyLimit({ accounts: [acc('a', 2800)], ops: [], rates: {}, now: d('2027-01-31') });
    expect(jan.nextDays).toBe(100); // February 2027: 28 days
    const leap = dailyLimit({ accounts: [acc('a', 2900)], ops: [], rates: {}, now: d('2028-01-31') });
    expect(leap.nextDays).toBe(100); // February 2028: 29 days
  });
});

describe('balances and reconciliation', () => {
  it('balance = base − app expenses; reconcile then spend', () => {
    const a = acc('a', 1000);
    let ops = [op('a', 100, '2026-11-01')];
    let spent = spentByAccount(ops);
    expect(accountBalance(a, spent)).toBe(900);
    a.balance_base = reconcileBase(a, 850, spent);
    expect(accountBalance(a, spent)).toBe(850);
    ops = [...ops, op('a', 50, '2026-11-02')];
    expect(accountBalance(a, spentByAccount(ops))).toBe(800);
  });
  it('deleting an old expense returns money', () => {
    const a = acc('a', 1000);
    expect(accountBalance(a, spentByAccount([]))).toBe(1000);
  });
});

describe('currency', () => {
  const rates = { USD: 2.7, AMD: 0.0069 };
  it('to GEL', () => expect(toGel(10, 'USD', rates)).toBe(27));
  it('AMD spent from TBC (GEL)', () => expect(convert(5000, 'AMD', 'GEL', rates)).toBeCloseTo(34.5));
  it('AMD spent from Ameria (AMD) stays AMD', () => expect(convert(5000, 'AMD', 'AMD', rates)).toBe(5000));
  it('GEL spent from Ameria converts to AMD', () => expect(convert(34.5, 'GEL', 'AMD', rates)).toBeCloseTo(5000));
  it('missing rate throws', () => expect(() => toGel(1, 'EUR', rates)).toThrow());
});

describe('month statistics', () => {
  const ops = [
    op('a', 300, '2026-11-05', { category_id: 'pets' }),
    op('a', 100, '2026-11-06', { category_id: 'food' }),
    ...Array.from({ length: 12 }, (_, i) => op('a', 120, `${addMonths('2026-11', -(i + 1))}-10`, { category_id: 'food' })),
  ];
  it('past month compares to full average', () => {
    const s = monthStats({ ops, month: '2026-11', now: d('2026-12-15') });
    expect(s.total).toBe(400);
    const food = s.rows.find((r) => r.categoryId === 'food');
    expect(food).toMatchObject({ share: 25, avgMonth: 120, delta: -17 });
    expect(s.rows[0].categoryId).toBe('pets');
    expect(s.rows[0].delta).toBe(null); // no history to compare
  });
  it('current month compares to the same part of an average month', () => {
    const s = monthStats({ ops, month: '2026-11', now: d('2026-11-15') }); // 15/30
    const food = s.rows.find((r) => r.categoryId === 'food');
    expect(food.avgCompare).toBe(60);
    expect(food.delta).toBe(67);
  });
});

describe('format and parse', () => {
  it('fmt', () => {
    expect(fmt(1048.73)).toBe('1 048,73 ₾');
    expect(fmt(-24.85)).toBe('−24,85 ₾');
    expect(fmt(2840, 'AMD')).toBe('2 840 ֏');
  });
  it('parseAmount', () => {
    expect(parseAmount('43,30')).toBe(43.3);
    expect(parseAmount('1 234.5')).toBe(1234.5);
    expect(parseAmount('-5')).toBeNaN();
    expect(parseAmount('1,234')).toBeNaN();
  });
  it('parseCsv with quotes and emoji', () => {
    const rows = parseCsv('id,note\r\n1,"a, ""b"""\r\n2,Dogs ❤️\r\n');
    expect(rows).toEqual([{ id: '1', note: 'a, "b"' }, { id: '2', note: 'Dogs ❤️' }]);
  });
});

describe('calculator', () => {
  const type = (keys) => [...keys].reduce((s, k) => kpInput(s, k), '');
  it('evaluates with precedence', () => {
    expect(evalExpr('12,5+30×2')).toBe(72.5);
    expect(evalExpr('100÷4−5')).toBe(20);
    expect(evalExpr('10÷3')).toBe(3.33);
    expect(evalExpr('42')).toBe(42);
    expect(evalExpr('0,5')).toBe(0.5);
  });
  it('percent works like the iPhone calculator', () => {
    expect(evalExpr('250−15%')).toBe(212.5);
    expect(evalExpr('250+18%')).toBe(295);
    expect(evalExpr('250×15%')).toBe(37.5);
    expect(evalExpr('250÷50%')).toBe(500);
    expect(evalExpr('15%')).toBe(0.15);
    expect(evalExpr('100+50−10%')).toBe(135);
  });
  it('ignores a trailing operator, rejects bad input', () => {
    expect(evalExpr('12+')).toBe(12);
    expect(evalExpr('')).toBe(null);
    expect(evalExpr('5÷0')).toBe(null);
    expect(evalExpr('abc')).toBe(null);
    expect(evalExpr('10−20')).toBe(-10);
    expect(evalExpr(kpFromNumber(-10))).toBe(-10);
    expect(evalExpr('−10+25')).toBe(15);
  });
  it('keypad input rules', () => {
    expect(type('12,345')).toBe('12,34');          // two decimals max
    expect(type('007')).toBe('7');                 // no leading zeros
    expect(type(',5')).toBe('0,5');
    expect(type('5+×3')).toBe('5×3');              // operator replaces operator
    expect(type('+5')).toBe('5');                  // no leading operator
    expect(type('5,,5')).toBe('5,5');
    expect(type('50%5')).toBe('50%');              // nothing after percent but an operator
    expect(type('50%%')).toBe('50%');
    expect(kpInput('12+3', '⌫')).toBe('12+');
    expect(kpInput('12+3', 'C')).toBe('');
    // a filled-in value: digits replace it, operators continue it
    expect(kpInput('1250', '3', true)).toBe('3');
    expect(kpInput('1250', ',', true)).toBe('0,');
    expect(kpInput('1250', '+', true)).toBe('1250+');
    expect(kpInput('1250', '%', true)).toBe('1250%');
    expect(kpInput('1250', '⌫', true)).toBe('125');
    expect(kpInput('−50', '+', true)).toBe('−50+');
  });
  it('helpers', () => {
    expect(kpPretty('250−15%')).toBe('250 − 15%');
    expect(kpFromNumber(212.5)).toBe('212,50');
    expect(kpFromNumber(42)).toBe('42');
    expect(kpHasOps('250')).toBe(false);
    expect(kpHasOps('250−15%')).toBe(true);
  });
});
