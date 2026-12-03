// Pure calculations: no network, no DOM. Covered by tests in calc.test.js.

export const round2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;

// ---------- Dates (local device time; the user is in Asia/Tbilisi) ----------
export const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayIso = (now = new Date()) => isoDate(now);
export const daysInMonth = (y, m0) => new Date(y, m0 + 1, 0).getDate();

/** Days left in the month, today included (last day → 1). */
export function daysLeft(now = new Date()) {
  return daysInMonth(now.getFullYear(), now.getMonth()) - now.getDate() + 1;
}

// ---------- Currency ----------
/** rates: { USD: 2.70, AMD: 0.0069, ... } = GEL per 1 unit. GEL is always 1. */
export function toGel(amount, currency, rates) {
  if (currency === 'GEL') return amount;
  const r = rates[currency];
  if (!r) throw new Error(`Нет курса ${currency}`);
  return amount * r;
}
export function convert(amount, from, to, rates) {
  if (from === to) return amount;
  const gel = toGel(amount, from, rates);
  if (to === 'GEL') return gel;
  const r = rates[to];
  if (!r) throw new Error(`Нет курса ${to}`);
  return gel / r;
}

// ---------- Balances ----------
/** Sum of app (non-imported) expenses per account, in the account's currency. */
export function spentByAccount(ops) {
  const m = {};
  for (const o of ops) {
    if (o.is_imported) continue;
    m[o.account_id] = (m[o.account_id] || 0) + Number(o.amount_account);
  }
  return m;
}
/** Current balance of one account in its own currency. */
export function accountBalance(acc, spent) {
  return round2(Number(acc.balance_base) - (spent[acc.id] || 0));
}
/** New balance_base so that the account shows `actual` now. */
export function reconcileBase(acc, actual, spent) {
  return round2(actual + (spent[acc.id] || 0));
}

// ---------- Daily limit ----------
/**
 * Total = free-money balance in GEL now. Spent today = today's app expenses on free accounts (GEL).
 * Limit = (Total + spent today) / days left. Available today = limit − spent today (may be negative).
 * A manual balance edit changes Total and therefore today's limit immediately.
 */
export function dailyLimit({ accounts, ops, rates, now = new Date() }) {
  const spent = spentByAccount(ops);
  const free = accounts.filter((a) => a.kind === 'free' && !a.archived);
  const freeIds = new Set(free.map((a) => a.id));
  const total = free.reduce((s, a) => s + toGel(accountBalance(a, spent), a.currency, rates), 0);
  const today = todayIso(now);
  const spentToday = ops
    .filter((o) => !o.is_imported && o.date === today && freeIds.has(o.account_id))
    .reduce((s, o) => s + Number(o.amount_gel), 0);
  const days = Math.max(1, daysLeft(now));
  const limit = (total + spentToday) / days;
  return {
    total: round2(total),
    spentToday: round2(spentToday),
    days,
    limit: round2(limit),
    available: round2(limit - spentToday),
    // What each remaining day gets if today's spending stops here: grows after underspending,
    // shrinks after overspending. On the last day of the month: per day of the whole next month.
    nextDays: round2(total / (days > 1 ? days - 1 : daysInMonth(now.getFullYear(), now.getMonth() + 1))),
    nextMonth: days === 1,
  };
}

// ---------- Statistics ----------
export const monthKey = (iso) => iso.slice(0, 7);
export function addMonths(key, n) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

/**
 * Category totals for a month with share and comparison to the average of the 12 previous months.
 * For the current month the average is scaled to the same part of the month (day N of M).
 * filter(op) decides which operations count (e.g. only free accounts).
 */
export function monthStats({ ops, month, now = new Date(), filter = () => true }) {
  const prevMonths = new Set(Array.from({ length: 12 }, (_, i) => addMonths(month, -(i + 1))));
  const cur = {}, prev = {};
  for (const o of ops) {
    if (!filter(o)) continue;
    const k = monthKey(o.date);
    const v = Number(o.amount_gel);
    if (k === month) cur[o.category_id] = (cur[o.category_id] || 0) + v;
    else if (prevMonths.has(k)) prev[o.category_id] = (prev[o.category_id] || 0) + v;
  }
  const total = Object.values(cur).reduce((s, v) => s + v, 0);
  const isCurrent = month === monthKey(todayIso(now));
  const [y, m] = month.split('-').map(Number);
  const fraction = isCurrent ? now.getDate() / daysInMonth(y, m - 1) : 1;
  const rows = Object.entries(cur)
    .map(([categoryId, amount]) => {
      const avgMonth = (prev[categoryId] || 0) / 12;
      const avgCompare = avgMonth * fraction;
      const delta = avgCompare > 0 ? Math.round(((amount - avgCompare) / avgCompare) * 100) : null;
      return {
        categoryId,
        amount: round2(amount),
        share: total > 0 ? Math.round((amount / total) * 100) : 0,
        avgMonth: round2(avgMonth),
        avgCompare: round2(avgCompare),
        delta,
      };
    })
    .sort((a, b) => b.amount - a.amount);
  return { total: round2(total), rows, isCurrent, fraction };
}

// ---------- Formatting ----------
export const SYMBOL = { GEL: '₾', USD: '$', EUR: '€', AMD: '֏', RUB: '₽', GBP: '£', TRY: '₺', BYN: 'Br' };
const NO_DECIMALS = new Set(['AMD', 'JPY', 'KRW']);
export function fmt(amount, currency = 'GEL', { sign = false } = {}) {
  const digits = NO_DECIMALS.has(currency) ? 0 : 2;
  const n = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    .format(Math.abs(amount))
    .replace(/ /g, ' ');
  const minus = amount < 0 ? '−' : sign && amount > 0 ? '+' : '';
  return `${minus}${n} ${SYMBOL[currency] || currency}`;
}
/** Parse "1 234,5" / "1234.50" → number or NaN. */
export function parseAmount(s) {
  const t = String(s ?? '').replace(/[\s ]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return NaN;
  return Number(t);
}

// ---------- CSV (history import) ----------
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.replace(/^﻿/, ''), r[i] ?? ''])));
}

// ---------- Calculator keypad ----------
// Expressions are kept as typed: digits, "," for decimals, operators + − × ÷ and % after a number.
export const KP_OPS = ['+', '−', '×', '÷'];
const isOp = (ch) => KP_OPS.includes(ch);
const lastNumber = (expr) => expr.split(/[+−×÷]/).pop();

/**
 * Apply one keypad key to an expression string and return the new string.
 * `fresh`: the field still holds a value that was filled in for you (the current balance, a saved amount).
 * Then a digit or comma starts a new number, while an operator or % continues from that value.
 */
export function kpInput(expr, key, fresh = false) {
  const s = fresh && (/^\d$/.test(key) || key === ',') ? '' : expr || '';
  const last = s.slice(-1);
  if (key === 'C') return '';
  if (key === '⌫') return s.slice(0, -1);
  if (/^\d$/.test(key)) {
    const num = lastNumber(s);
    if (last === '%' || s.length >= 40) return s;
    if (/,\d\d$/.test(num)) return s;                       // already two decimals
    if (num === '0') return s.slice(0, -1) + key;           // no leading zeros
    return s + key;
  }
  if (key === ',') {
    const num = lastNumber(s);
    if (last === '%' || num.includes(',')) return s;
    return s + (num === '' ? '0,' : ',');
  }
  if (key === '%') {
    if (!/[\d,]$/.test(s)) return s;
    return s.replace(/,$/, '') + '%';
  }
  if (isOp(key)) {
    if (s === '') return s;
    if (isOp(last)) return s.slice(0, -1) + key;
    return s.replace(/,$/, '') + key;
  }
  return s;
}

/**
 * Value of an expression or null if it can't be computed. A trailing operator is ignored.
 * × and ÷ go before + and −. Percent works like the iPhone calculator:
 * a + b% = a + a·b/100, a − b% = a − a·b/100, a × b% = a·b/100, a ÷ b% = a / (b/100), b% alone = b/100.
 */
export function evalExpr(expr) {
  let s = String(expr ?? '').replace(/\s/g, '');
  while (s && (isOp(s.slice(-1)) || s.slice(-1) === ',')) s = s.slice(0, -1);
  if (!s) return null;
  const tokens = s.match(/\d+(?:,\d*)?%?|[+−×÷]/g);
  if (!tokens || tokens.join('') !== s) return null;
  // Split into additive terms; each term is a chain of × and ÷.
  const terms = [];
  let sign = 1, chain = [];
  const flush = () => { if (chain.length) terms.push({ sign, chain }); chain = []; };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === '+' || t === '−') {
      if (i === 0 && t === '−') { sign = -1; continue; }   // a negative result kept from before
      if (i === 0 || isOp(tokens[i - 1])) return null;
      flush(); sign = t === '+' ? 1 : -1;
    } else if (t === '×' || t === '÷') {
      if (i === 0 || isOp(tokens[i - 1])) return null;
      chain.push(t);
    } else {
      chain.push({ value: Number(t.replace('%', '').replace(',', '.')), pct: t.endsWith('%') });
    }
  }
  flush();
  let total = 0;
  for (const { sign: sg, chain: ch } of terms) {
    let v;
    if (ch.length === 1 && ch[0].pct && terms.length > 1 && total !== 0) v = total * ch[0].value / 100; // a ± b%
    else {
      v = ch[0].pct ? ch[0].value / 100 : ch[0].value;
      for (let i = 1; i < ch.length; i += 2) {
        const n = ch[i + 1].pct ? ch[i + 1].value / 100 : ch[i + 1].value;
        if (ch[i] === '×') v *= n;
        else { if (n === 0) return null; v /= n; }
      }
    }
    total += sg * v;
  }
  return Number.isFinite(total) ? round2(total) : null;
}

/** "250−15%" → "250 − 15%" for display. */
export const kpPretty = (expr) => String(expr || '').replace(/([+−×÷])/g, ' $1 ');
/** Number → expression string the keypad can continue editing: 212.5 → "212,50", 42 → "42". */
export const kpFromNumber = (n) => {
  if (!Number.isFinite(n)) return '';
  const r = round2(n);
  return (Number.isInteger(r) ? String(r) : r.toFixed(2)).replace('.', ',').replace('-', '−');
};
/** True when the expression has something to compute (an operator or a percent). */
export const kpHasOps = (expr) => /[+−×÷%]/.test(String(expr || '').replace(/^−/, ''));
