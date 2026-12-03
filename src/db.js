// Data access. Two backends with the same interface:
//  - Supabase (real data, private per user)
//  - demo (in memory, opened with ?demo, for trying the interface)
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { DEFAULT_ACCOUNTS, DEFAULT_CATEGORIES, DEFAULT_GOALS } from './defaults.js';
import { todayIso } from './calc.js';

// ---------- Exchange rates ----------
async function fetchJson(url) {
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
/** Official NBG rates for a date → { USD: 2.70, AMD: 0.0069, ... } (GEL per 1 unit). */
export async function fetchNbgRates(date) {
  try {
    const rows = await fetchJson(`https://api.frankfurter.dev/v2/providers/nbg/rates?base=GEL&date=${date}`);
    const out = {};
    for (const r of rows) if (r.quote !== 'GEL' && r.rate > 0) out[r.quote] = 1 / r.rate;
    if (Object.keys(out).length) return out;
  } catch { /* fall through to the bank's own endpoint */ }
  const data = await fetchJson(`https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/en/json/?date=${date}`);
  const out = {};
  for (const c of data?.[0]?.currencies || []) if (c.rate > 0) out[c.code] = c.rate / (c.quantity || 1);
  if (!Object.keys(out).length) throw new Error('Пустой ответ НБГ');
  return out;
}

// ---------- Supabase backend ----------
function supabaseBackend() {
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  const ratesCache = {};

  async function selectAll(table, order, filter = (q) => q) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      let q = filter(sb.from(table).select('*')).range(from, from + 999);
      for (const [col, asc] of order) q = q.order(col, { ascending: asc });
      const rows = ok(await q);
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  }

  return {
    demo: false,
    async session() { return ok(await sb.auth.getSession()).session; },
    onAuth(cb) { sb.auth.onAuthStateChange((_e, s) => cb(s)); },
    async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async signUp(email, password) {
      const d = ok(await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.href.split('#')[0] } }));
      return { needsConfirm: !d.session };
    },
    async signOut() { await sb.auth.signOut(); },

    async ensureDefaults() {
      const accs = ok(await sb.from('accounts').select('id').limit(1));
      if (!accs.length) ok(await sb.from('accounts').insert(DEFAULT_ACCOUNTS));
      const cats = ok(await sb.from('categories').select('id').limit(1));
      if (!cats.length) ok(await sb.from('categories').insert(DEFAULT_CATEGORIES));
      const goals = ok(await sb.from('goals').select('id').limit(1));
      if (!goals.length) ok(await sb.from('goals').insert(DEFAULT_GOALS));
    },
    /**
     * Everything the home screen needs. With `since` (YYYY-MM-DD) only recent operations are loaded:
     * those on or after `since`, plus every expense made in the app (balances depend on them).
     */
    async loadAll(since) {
      const recent = since ? (q) => q.or(`date.gte.${since},is_imported.eq.false`) : undefined;
      const [accounts, categories, ops, goals] = await Promise.all([
        selectAll('accounts', [['sort_order', true]]),
        selectAll('categories', [['sort_order', true]]),
        selectAll('operations', [['date', false], ['created_at', false]], recent),
        selectAll('goals', [['sort_order', true], ['created_at', true]]),
      ]);
      return { accounts, categories, ops, goals };
    },

    /** The rest of the history: imported operations before `since`. */
    async loadOlder(since) {
      return selectAll('operations', [['date', false], ['created_at', false]], (q) => q.lt('date', since).eq('is_imported', true));
    },
    async addOp(o) { return ok(await sb.from('operations').insert(o).select().single()); },
    async updateOp(id, p) { return ok(await sb.from('operations').update(p).eq('id', id).select().single()); },
    async deleteOp(id) { ok(await sb.from('operations').delete().eq('id', id)); },
    async updateAccount(id, p) { return ok(await sb.from('accounts').update(p).eq('id', id).select().single()); },
    async addCategory(c) { return ok(await sb.from('categories').insert(c).select().single()); },
    async updateCategory(id, p) { return ok(await sb.from('categories').update(p).eq('id', id).select().single()); },
    async deleteCategory(id) { ok(await sb.from('categories').delete().eq('id', id)); },
    async addGoal(g) { return ok(await sb.from('goals').insert(g).select().single()); },
    async updateGoal(id, p) { return ok(await sb.from('goals').update(p).eq('id', id).select().single()); },
    async deleteGoal(id) { ok(await sb.from('goals').delete().eq('id', id)); },

    /** Rates for a date: stored copy → NBG → latest stored before that date. */
    async rates(date = todayIso()) {
      if (ratesCache[date]) return ratesCache[date];
      const stored = ok(await sb.from('fx_rates').select('currency,rate').eq('date', date));
      if (stored.length) return (ratesCache[date] = Object.fromEntries(stored.map((r) => [r.currency, Number(r.rate)])));
      try {
        const fresh = await fetchNbgRates(date);
        const rows = Object.entries(fresh).map(([currency, rate]) => ({ date, currency, rate }));
        await sb.from('fx_rates').upsert(rows, { onConflict: 'date,currency', ignoreDuplicates: true });
        return (ratesCache[date] = fresh);
      } catch {
        const last = ok(await sb.from('fx_rates').select('date').lte('date', date).order('date', { ascending: false }).limit(1));
        if (!last.length) return {};
        const rows = ok(await sb.from('fx_rates').select('currency,rate').eq('date', last[0].date));
        return Object.fromEntries(rows.map((r) => [r.currency, Number(r.rate)]));
      }
    },

    async importHistory(rows, onProgress) {
      for (let i = 0; i < rows.length; i += 500) {
        ok(await sb.from('operations').upsert(rows.slice(i, i + 500), { onConflict: 'id', ignoreDuplicates: true }));
        onProgress?.(Math.min(i + 500, rows.length));
      }
    },
    async addAccount(a) { return ok(await sb.from('accounts').insert(a).select().single()); },
  };
}

// ---------- Demo backend ----------
function demoBackend() {
  let n = 0;
  const id = () => `demo-${++n}`;
  const accounts = DEFAULT_ACCOUNTS.map((a) => ({ ...a, id: id(), archived: false, balance_base: 0 }));
  const [tbc, ameria, cash, credo] = accounts;
  tbc.balance_base = 1180.44; ameria.balance_base = 2840; cash.balance_base = 0; credo.balance_base = 312.4;
  const categories = DEFAULT_CATEGORIES.map((c) => ({ ...c, id: id(), archived: false }));
  const cat = (name) => categories.find((c) => c.name === name).id;
  const today = todayIso();
  const mk = (date, c, a, amount, note, extra = {}) => ({
    id: id(), date, category_id: cat(c), account_id: a.id, amount, currency: 'GEL', amount_account: amount,
    amount_gel: amount, note, is_imported: false, created_at: new Date().toISOString(), ...extra,
  });
  const ops = [
    mk(today, 'Groceries', tbc, 51.88, 'Nikora'),
    mk('2026-11-19', 'Utilities', tbc, 70.65, 'Electricity'),
    mk('2026-11-18', 'Pets', tbc, 54.78, 'Dogs'),
    mk('2026-11-17', 'Groceries', tbc, 43.3, 'Nikora'),
    mk('2026-10-12', 'Restaurants & Cafe', tbc, 120, 'Dinner', { is_imported: true }),
  ];
  const goals = DEFAULT_GOALS.map((g) => ({ ...g, id: id(), saved: 1200, target: 6000 }));
  const find = (arr, i) => arr.find((x) => x.id === i);
  const patch = (arr, i, p) => Object.assign(find(arr, i), p);
  const del = (arr, i) => arr.splice(arr.findIndex((x) => x.id === i), 1);
  return {
    demo: true,
    async session() { return { user: { email: 'demo' } }; },
    onAuth() {},
    async signIn() {}, async signUp() { return {}; }, async signOut() { location.search = ''; },
    async ensureDefaults() {},
    async loadAll(since) {
      const recent = since ? ops.filter((o) => o.date >= since || !o.is_imported) : ops;
      return structuredClone({ accounts, categories, ops: recent, goals });
    },
    async loadOlder(since) {
      await new Promise((r) => setTimeout(r, 400)); // let the demo show the loading state
      return structuredClone(ops.filter((o) => o.date < since && o.is_imported));
    },
    async addOp(o) { const r = { ...o, id: id(), is_imported: false, created_at: new Date().toISOString() }; ops.unshift(r); return r; },
    async updateOp(i, p) { return patch(ops, i, p); },
    async deleteOp(i) { del(ops, i); },
    async updateAccount(i, p) { return patch(accounts, i, p); },
    async addCategory(c) { const r = { ...c, id: id(), archived: false }; categories.push(r); return r; },
    async updateCategory(i, p) { return patch(categories, i, p); },
    async deleteCategory(i) { del(categories, i); },
    async addGoal(g) { const r = { ...g, id: id() }; goals.push(r); return r; },
    async updateGoal(i, p) { return patch(goals, i, p); },
    async deleteGoal(i) { del(goals, i); },
    async rates() { return { USD: 2.7, EUR: 2.92, AMD: 0.0069, RUB: 0.034 }; },
    async importHistory(rows, onProgress) { ops.push(...rows); onProgress?.(rows.length); },
    async addAccount(a) { const r = { ...a, id: id() }; accounts.push(r); return r; },
  };
}

export const db = new URLSearchParams(location.search).has('demo') ? demoBackend() : supabaseBackend();
