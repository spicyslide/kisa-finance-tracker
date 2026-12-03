import './styles.css';
import Sortable from 'sortablejs';
import { db } from './db.js';
import {
  dailyLimit, spentByAccount, accountBalance, reconcileBase, toGel, convert, monthStats, monthKey,
  addMonths, todayIso, daysLeft, fmt, parseAmount, parseCsv, round2, SYMBOL,
  evalExpr, kpInput, kpPretty, kpFromNumber, kpHasOps,
} from './calc.js';
import { QUICK_CURRENCIES, ALL_CURRENCIES, CATEGORY_ICONS, PALETTE } from './defaults.js';

// ---------------------------------------------------------------- state
const app = document.getElementById('app');
const skeleton = app.innerHTML; // home-screen skeleton from index.html, reused while loading
const state = {
  phase: 'loading',          // loading | login | ready
  login: { mode: 'in', error: '', info: '' },
  data: { accounts: [], categories: [], ops: [], goals: [] },
  rates: {},
  missingRates: [],
  sheet: null,               // { type, ... }
  form: null,                // expense form
  historyLimit: 150,
  olderError: false,         // fetching the older history failed (no automatic retries)
  full: false,               // older history (before state.since) is loaded too
  since: null,               // start of the recent period loaded at startup
  stats: { month: monthKey(todayIso()), freeOnly: false, hint: null },
  toast: '',
  busy: false,
  imp: null,                 // import screen state
  kpFresh: false,            // keypad field still holds the filled-in value (digits replace it, operators continue it)
  kp: null,                  // calculator keypad: which field it types into ('amount' | 'actual' | 'gsaved' | 'gtarget')
};
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byId = (arr, id) => arr.find((x) => x.id === id);
const cats = () => state.data.categories;
const accs = () => state.data.accounts;
const route = () => (location.hash.replace(/^#\/?/, '') || 'home').split('/');
const go = (r) => { location.hash = `#/${r}`; };
const symbol = (c) => SYMBOL[c] || c;

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const plural = (n, one, few, many) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
};
const parseIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dayLong = (iso) => { const d = parseIso(iso); return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}, ${WEEKDAYS[d.getDay()]}`; };
const MONTHS_SHORT = ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
const dayShort = (iso) => { const d = parseIso(iso); return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`; };
const dateLabel = (iso) => {
  const t = todayIso();
  if (iso === t) return 'Сегодня';
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (iso === todayIso(y)) return 'Вчера';
  const d = parseIso(iso); return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
};

const catTile = (c, size = 36, round = false) => {
  const icon = c?.icon || 'default';
  return `<span class="ct" aria-hidden="true" style="width:${size}px;height:${size}px;border-radius:${round ? '50%' : `${Math.round(size * 0.28)}px`};background:${c?.tile_bg || '#EEEEF0'};color:${c?.tile_fg || '#48484A'}"><i style="-webkit-mask-image:url(icons/${icon}.svg);mask-image:url(icons/${icon}.svg)"></i></span>`;
};
const accTile = (a, size = 32) => `<span class="at" style="width:${size}px;height:${size}px"><img src="icons/${a?.icon || 'archive'}.svg" alt=""></span>`;
const svg = {
  plus: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  left: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  chev: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#AEAEB2" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  back: '<svg width="26" height="22" viewBox="0 0 26 22" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M8 2h15a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 23 20H8l-6.5-9z"/><path d="M12 7l8 8M20 7l-8 8"/></svg>',
  grip: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 9h14M5 15h14"/></svg>',
};

// ---------- calculator keypad
const kpGet = (t) => (t === 'amount' ? state.form?.amount : t === 'actual' ? state.sheet?.actual
  : t === 'gsaved' ? state.sheet?.draft?.saved : t === 'gtarget' ? state.sheet?.draft?.target : '') || '';
function kpSet(t, v) {
  if (t === 'amount') state.form.amount = v;
  else if (t === 'actual') state.sheet.actual = v;
  else if (t === 'gsaved') state.sheet.draft.saved = v;
  else if (t === 'gtarget') state.sheet.draft.target = v;
}
/** Replace the expression with its result (on «Готово» or when leaving the field). */
function kpCommit() {
  const t = state.kp;
  if (!t) return;
  const e = kpGet(t);
  if (kpHasOps(e) || /,$/.test(e)) { const v = evalExpr(e); kpSet(t, v === null ? '' : kpFromNumber(v)); }
  state.kp = null; state.kpFresh = false;
}
/** The tappable value of a keypad field: expression with a caret while typing, result preview under it. */
function kpField(t, { placeholder = '0', sym = '', big = false } = {}) {
  const e = kpGet(t), on = state.kp === t;
  const v = kpHasOps(e) ? evalExpr(e) : null;
  const text = e ? `<span class="kp-num">${esc(kpPretty(e))}</span>` : `<span class="ph">${esc(placeholder)}</span>`;
  return `<button class="kp-field ${big ? 'big' : ''} ${on ? 'on' : ''} ${on && state.kpFresh && e ? 'fresh' : ''} ${e.length > 9 ? 'long' : ''}" data-kp="${t}" aria-label="Сумма">
    <span class="kp-expr">${text}${on ? '<span class="caret"></span>' : ''}${sym ? `<span class="sym">${esc(sym)}</span>` : ''}</span>
    ${on && v !== null ? `<span class="kp-preview ${v < 0 ? 'minus' : ''}">= ${fmt(v).replace(/ ₾$/, '')}${sym ? ` ${esc(sym)}` : ''}</span>` : ''}</button>`;
}
const KP_KEYS = [['C', 'fn', 'Стереть всё'], ['⌫', 'fn', 'Стереть символ'], ['%', 'fn', 'Процент'], ['÷', 'op', 'Разделить'],
  ['7'], ['8'], ['9'], ['×', 'op', 'Умножить'], ['4'], ['5'], ['6'], ['−', 'op', 'Минус'],
  ['1'], ['2'], ['3'], ['+', 'op', 'Плюс'], [','], ['0']];
function keypad() {
  if (!state.kp) return '';
  return `<div class="kpad" role="group" aria-label="Калькулятор">${KP_KEYS.map(([k, c = '', label]) =>
    `<button class="k ${c}" data-key="${k}" ${label ? `aria-label="${label}"` : ''}>${k === '⌫' ? svg.back : k}</button>`).join('')}
    <button class="k done" data-key="done">Готово</button></div>`;
}

function toast(msg) {
  state.toast = msg; render();
  clearTimeout(toast.t); toast.t = setTimeout(() => { state.toast = ''; render(); }, 3500);
}
async function guard(fn) {
  if (state.busy) return;
  state.busy = true; render();
  try { await fn(); } catch (e) { console.error(e); toast(e.message || 'Ошибка'); } finally { state.busy = false; render(); }
}

// ---------------------------------------------------------------- derived values
function ratesWithGaps() {
  const r = { ...state.rates };
  const missing = [];
  for (const a of accs()) if (!a.archived && a.currency !== 'GEL' && !r[a.currency]) { missing.push(a.currency); r[a.currency] = 0; }
  state.missingRates = [...new Set(missing)];
  return r;
}
function sortedOps() {
  return [...state.data.ops].sort((a, b) => (a.date === b.date ? String(b.created_at).localeCompare(String(a.created_at)) : a.date < b.date ? 1 : -1));
}

// ---------------------------------------------------------------- views
function tabbar(active) {
  const t = (r, label, icon) => {
    const on = active === r;
    const url = `url(icons/tab-${icon}.svg)`;
    return `<button class="tab ${on ? 'on' : ''}" data-go="${r}" aria-current="${on ? 'page' : 'false'}"><i class="tab-ic" aria-hidden="true" style="-webkit-mask-image:${url};mask-image:${url}"></i><span>${label}</span></button>`;
  };
  return `<nav class="dock" aria-label="Разделы"><div class="dock-bar">${t('home', 'Главная', 'home')}${t('history', 'История', 'history')}${t('stats', 'Статистика', 'stats')}${t('fund', 'Фонд', 'fund')}</div>
    <button class="dock-add" data-go="add" aria-label="Добавить расход">${svg.plus}</button></nav>`;
}

function opRow(o, { swipe = false, showDate = !swipe } = {}) {
  const c = byId(cats(), o.category_id), a = byId(accs(), o.account_id);
  const meta = showDate ? `${esc(c?.name)} · ${esc(a?.name)} · ${dayShort(o.date)}` : `${esc(c?.name)} · ${esc(a?.name)}`;
  const inner = `${catTile(c, 36)}
    <span class="grow" style="display:flex;flex-direction:column"><span class="ellipsis" style="font-size:15px">${esc(o.note || c?.name || '')}</span>
    <span class="xs muted ellipsis">${meta}</span></span>
    <span class="amt" style="font-size:15px">−${fmt(Number(o.amount), o.currency).replace('−', '')}</span>`;
  if (!swipe) return `<button class="item" data-edit="${o.id}">${inner}</button>`;
  return `<div class="swipe"><button class="del" data-del="${o.id}">Удалить</button><button class="item" data-edit="${o.id}">${inner}</button></div>`;
}

function homeView() {
  const rates = ratesWithGaps();
  const spent = spentByAccount(state.data.ops);
  const lim = dailyLimit({ accounts: accs(), ops: state.data.ops, rates });
  const now = new Date();
  const free = accs().filter((a) => !a.archived && a.kind === 'free');
  const reserve = accs().filter((a) => !a.archived && a.kind === 'reserve');
  const accRow = (a) => {
    const bal = accountBalance(a, spent);
    const right = a.currency === 'GEL'
      ? `<span class="amt" style="font-size:16px">${fmt(bal)}</span>`
      : `<span class="amt-col"><span class="amt" style="font-size:16px">${rates[a.currency] ? fmt(toGel(bal, a.currency, rates)) : '—'}</span><span class="xs muted">${fmt(bal, a.currency)}</span></span>`;
    return `<button class="item" data-reconcile="${a.id}">${accTile(a)}<span class="grow" style="font-size:16px">${esc(a.name)}</span>${right}</button>`;
  };
  const recent = sortedOps().slice(0, 5);
  const days = daysLeft(now);
  return `<div class="screen"><main class="content">
    <div style="display:flex;flex-direction:column">
      <span class="head-date">${now.getDate()} ${MONTHS_GEN[now.getMonth()]}</span>
      <span class="small muted">осталось ${days} ${plural(days, 'день', 'дня', 'дней')}</span>
    </div>
    <section class="card hero">
      <div class="kv"><span class="muted" style="font-size:15px">Доступно сегодня</span>
        <span class="big ${lim.available < 0 ? 'minus' : 'plus'}">${fmt(lim.available)}</span></div>
      <div class="sep"></div>
      <div class="spread">
        <div class="kv"><span class="small muted nowrap">Лимит на следующие дни</span><b>${fmt(lim.nextDays)}</b></div>
        <div class="kv right"><span class="small muted nowrap">Свободных всего</span><b>${fmt(lim.total)}</b></div>
      </div>
      ${state.missingRates.length ? `<span class="xs minus">Нет курса ${state.missingRates.join(', ')} — эти счета не учтены. Проверьте интернет.</span>` : ''}
    </section>
    <section class="card list">${free.map(accRow).join('')}</section>
    ${reserve.length ? `<section class="card list reserve">${reserve.map(accRow).join('')}</section>` : ''}
    <div class="section-head"><b>Последние операции</b><button class="link muted" style="background:none;border:none;font-size:15px" data-go="history">Все</button></div>
    ${recent.length ? `<section class="card" style="overflow:hidden">${recent.map((o) => opRow(o, { swipe: true, showDate: true })).join('')}</section>`
      : '<section class="card list"><div class="small muted" style="padding:16px 0">Пока пусто. Нажмите «+», чтобы добавить расход.</div></section>'}
  </main>
  ${tabbar('home')}</div>`;
}

// ---------- expense form
function newForm(op) {
  const activeAccs = accs().filter((a) => !a.archived);
  if (op) {
    return { id: op.id, amount: kpFromNumber(Number(op.amount)), currency: op.currency, accountId: op.account_id,
      date: op.date, note: op.note || '', categoryId: op.category_id, showNote: !!op.note, imported: op.is_imported };
  }
  const lastAcc = store.get('lastAccount');
  return {
    id: null, amount: '', currency: store.get('lastCurrency', 'GEL'),
    accountId: byId(activeAccs, lastAcc) ? lastAcc : activeAccs[0]?.id,
    date: todayIso(), note: '', categoryId: null, showNote: false,
  };
}
function addView() {
  const f = state.form;
  const acc = byId(accs(), f.accountId);
  const quick = QUICK_CURRENCIES.includes(f.currency) ? QUICK_CURRENCIES : [...QUICK_CURRENCIES, f.currency];
  const activeCats = cats().filter((c) => !c.archived || c.id === f.categoryId);
  const valid = evalExpr(f.amount) > 0 && f.categoryId && f.accountId;
  return `<div class="screen white ${state.kp ? 'kp-open' : ''}"><main class="content white" style="padding-bottom:calc(24px + var(--safe-bottom))">
    <div class="topbar"><button class="link" data-back>Отмена</button><span class="title">${f.id ? 'Расход' : 'Новый расход'}</span><span></span></div>
    ${kpField('amount', { sym: symbol(f.currency), big: true })}
    <div class="chips center">${quick.map((c) => `<button class="chip ${c === f.currency ? 'on' : ''}" data-cur="${c}">${c}</button>`).join('')}<button class="chip muted" data-sheet="currency">Ещё…</button></div>
    <div class="chips">
      <button class="pill" data-sheet="account">Счёт: ${esc(acc?.name || '—')} ▾</button>
      <label class="pill">${dateLabel(f.date)} ▾<input type="date" id="date" value="${f.date}" max="${todayIso()}" aria-label="Дата"></label>
      ${f.showNote ? '' : `<button class="pill muted" data-note>+ Комментарий</button>`}
    </div>
    ${f.showNote ? `<input id="note" class="note-input" placeholder="Комментарий" value="${esc(f.note)}" maxlength="200">` : ''}
    <div class="section-head" style="padding:2px 4px 0"><span class="small muted">Категория</span><button class="small muted" style="background:none;border:none" data-go="categories">Изменить список</button></div>
    <div class="cat-grid">${activeCats.map((c) => `<button class="cat ${c.id === f.categoryId ? 'on' : ''}" data-cat="${c.id}" aria-pressed="${c.id === f.categoryId}">${catTile(c, 48, true)}<span>${esc(c.name)}</span></button>`).join('')}</div>
    <button class="btn" data-save ${valid && !state.busy ? '' : 'disabled'}>${f.id ? 'Сохранить' : 'Добавить'}</button>
    ${f.id ? `<button class="btn danger" data-del="${f.id}">Удалить расход</button>` : ''}
    ${f.imported ? '<span class="xs muted" style="text-align:center">Запись из истории: на балансы не влияет.</span>' : ''}
  </main>${keypad()}</div>`;
}

// ---------- history
function historyView() {
  const all = sortedOps();
  const shown = all.slice(0, state.historyLimit);
  const totals = {};
  for (const o of all) totals[o.date] = (totals[o.date] || 0) + Number(o.amount_gel);
  const groups = [];
  for (const o of shown) {
    const g = groups[groups.length - 1];
    if (g && g.date === o.date) g.ops.push(o); else groups.push({ date: o.date, ops: [o] });
  }
  return `<div class="screen"><main class="content">
    <div class="h1">История</div>
    ${groups.map((g) => `<div class="day-head"><b>${dayLong(g.date)}</b><span>${fmt(-totals[g.date])}</span></div>
      <section class="card" style="overflow:hidden">${g.ops.map((o) => opRow(o, { swipe: true })).join('')}</section>`).join('')}
    ${all.length > shown.length ? `<button class="btn light" data-more>Показать ещё</button>`
      : !state.full ? `<button class="btn light" data-older ${olderLoading ? 'disabled' : ''}>${olderLoading ? 'Загружаю…' : state.olderError ? 'Не загрузилось — повторить' : 'Показать более ранние'}</button>` : ''}
    ${!all.length ? '<div class="small muted" style="padding:0 4px">Операций пока нет.</div>' : ''}
    <span class="xs muted" style="padding:0 4px">Свайп влево — удалить. Нажатие — открыть для правки.</span>
    <button class="btn light" data-go="import" style="margin-top:8px">Импорт истории из файла</button>
  </main>${tabbar('history')}</div>`;
}

// ---------- stats
function statsLoadingView() {
  const bar = (w, h) => `<span class="sk" style="width:${w};height:${h}px"></span>`;
  const row = `<div class="item"><span class="sk sk-tile"></span><span class="grow">${bar('50%', 15)}</span>${bar('70px', 15)}</div>`;
  return `<div class="screen"><main class="content" aria-busy="true">
    <div class="h1">Статистика</div>
    ${state.olderError ? `<span class="small muted" style="padding:0 4px">Не удалось загрузить историю. Проверьте интернет.</span>
      <button class="btn light" data-older>Повторить</button>` : '<span class="small muted" style="padding:0 4px">Загружаю историю…</span>'}
    <section class="card hero">${bar('140px', 14)}${bar('180px', 40)}</section>
    <section class="card list">${row.repeat(6)}</section>
  </main>${tabbar('stats')}</div>`;
}
function statsView() {
  const s = state.stats;
  const freeIds = new Set(accs().filter((a) => a.kind === 'free').map((a) => a.id));
  const st = monthStats({ ops: state.data.ops, month: s.month, filter: s.freeOnly ? (o) => freeIds.has(o.account_id) : undefined });
  const [y, m] = s.month.split('-').map(Number);
  const first = state.data.ops.reduce((min, o) => (o.date < min ? o.date : min), todayIso());
  const canPrev = s.month > monthKey(first);
  const canNext = s.month < monthKey(todayIso());
  const monthName = MONTHS_NOM[m - 1].toLowerCase();
  const rows = st.rows.map((r) => {
    const c = byId(cats(), r.categoryId);
    const key = `${r.categoryId}`;
    const open = s.hint && s.hint.startsWith(key + ':') ? s.hint.split(':')[1] : null;
    const deltaTxt = r.delta === null ? '—' : `${r.delta > 0 ? '↑' : '↓'} ${Math.abs(r.delta)}%`;
    const deltaColor = r.delta === null ? 'var(--muted)' : r.delta > 0 ? 'var(--up)' : 'var(--down)';
    let hint = '';
    if (open === 'share') hint = `Доля категории во всех расходах за ${monthName} ${y}.`;
    if (open === 'delta') {
      hint = r.delta === null
        ? 'За предыдущие 12 месяцев расходов в этой категории не было — сравнивать не с чем.'
        : `${r.delta >= 0 ? `На ${r.delta}% больше` : `На ${Math.abs(r.delta)}% меньше`}, чем в среднем за ${st.isCurrent ? `те же ${new Date().getDate()} дней месяца` : 'месяц'}. Среднее за предыдущие 12 месяцев: ${fmt(st.isCurrent ? r.avgCompare : r.avgMonth)}.`;
    }
    return `<div class="srow">
      <div class="row" style="gap:10px">${catTile(c, 28)}<span class="grow ellipsis" style="font-size:15px">${esc(c?.name || '—')}</span><span class="amt" style="font-size:15px">${fmt(r.amount)}</span></div>
      <div class="row" style="gap:10px;padding-left:38px"><div class="bar"><div style="width:${r.share}%"></div></div>
        <button class="pct muted" data-hint="${key}:share">${r.share}%</button>
        <button class="pct" style="color:${deltaColor};font-weight:600" data-hint="${key}:delta">${deltaTxt}</button></div>
      ${hint ? `<div class="hint">${hint}</div>` : ''}
    </div>`;
  }).join('');
  return `<div class="screen"><main class="content">
    <div class="month-nav"><button class="round" data-month="-1" aria-label="Предыдущий месяц" ${canPrev ? '' : 'disabled'}>${svg.left}</button>
      <span style="font-size:20px;font-weight:700">${MONTHS_NOM[m - 1]} ${y}</span>
      <button class="round" data-month="1" aria-label="Следующий месяц" ${canNext ? '' : 'disabled'}>${svg.right}</button></div>
    <div class="seg"><button class="${s.freeOnly ? '' : 'on'}" data-free="0">Все счета</button><button class="${s.freeOnly ? 'on' : ''}" data-free="1">Только свободные</button></div>
    <section class="card" style="padding:18px 20px;display:flex;flex-direction:column;gap:2px"><span class="small muted">Потрачено за месяц</span>
      <span style="font-size:34px;font-weight:700;letter-spacing:-.5px">${fmt(st.total)}</span></section>
    ${st.rows.length ? `<section class="card" style="padding:4px 16px">${rows}</section>` : '<div class="small muted" style="padding:0 4px">В этом месяце расходов нет.</div>'}
  </main>${tabbar('stats')}</div>`;
}

// ---------- fund
function fundView() {
  const goals = state.data.goals;
  return `<div class="screen"><main class="content">
    <div class="h1">Фонд</div>
    ${goals.map((g) => {
      const saved = Number(g.saved), target = Number(g.target);
      const pct = target > 0 ? Math.min(100, Math.round((saved / target) * 100)) : 0;
      return `<button class="card goal" data-goal="${g.id}">
        <div class="row">${catTile({ icon: 'piggybank', tile_bg: '#FDE7EE', tile_fg: '#B0306E' }, 40)}<span class="grow" style="font-size:17px;font-weight:600">${esc(g.name)}</span>${svg.chev}</div>
        <div class="kv"><span class="small muted">Накоплено</span><span style="font-size:30px;font-weight:700">${fmt(saved, g.currency)}</span></div>
        <div class="progress"><div style="width:${pct}%"></div></div>
        <div class="two"><div class="kv"><span class="xs muted">Цель</span><span style="font-size:15px;font-weight:600">${fmt(target, g.currency)}</span></div>
          <div class="kv"><span class="xs muted">Осталось</span><span style="font-size:15px;font-weight:600">${fmt(Math.max(0, target - saved), g.currency)}</span></div></div>
      </button>`;
    }).join('')}
    <button class="btn dashed" data-goal="new">+ Новая цель</button>
  </main>${tabbar('fund')}</div>`;
}

// ---------- categories
function categoriesView() {
  const active = cats().filter((c) => !c.archived);
  const archived = cats().filter((c) => c.archived);
  return `<div class="screen"><main class="content">
    <div class="topbar"><button class="link" data-back>‹ Назад</button><span class="title">Категории</span><span></span></div>
    <section class="card" style="padding:0 16px" id="catlist">${active.map((c) => `
      <div class="item" data-id="${c.id}">${catTile(c, 30)}
        <button class="grow" style="text-align:left;border:none;background:none;font-size:16px;min-height:44px;padding:0" data-catedit="${c.id}">${esc(c.name)}</button>
        <span class="handle" aria-label="Перетащить">${svg.grip}</span></div>`).join('')}</section>
    <button class="btn dashed" data-catedit="new">+ Добавить категорию</button>
    <span class="xs muted" style="padding:0 4px">Нажатие — переименовать или сменить иконку. Перетаскивание за ≡ — порядок.</span>
    ${archived.length ? `<div class="section-head"><span class="small muted">В архиве</span></div>
      <section class="card list">${archived.map((c) => `<button class="item" data-catedit="${c.id}">${catTile(c, 30)}<span class="grow muted">${esc(c.name)}</span></button>`).join('')}</section>` : ''}
    <div style="height:12px"></div>
    <button class="btn light" data-go="import">Импорт истории из файла</button>
    <button class="btn danger" data-logout>Выйти из аккаунта</button>
  </main></div>`;
}

// ---------- import
function importView() {
  const s = state.imp || {};
  let body = `<p class="small muted" style="margin:0">Загрузите файл <b>history_import.csv</b>. Записи попадут в историю и статистику, но <b>не изменят текущие балансы</b>. Повторная загрузка того же файла не создаст дублей.</p>
    <label class="btn light" style="display:flex;align-items:center;justify-content:center">Выбрать файл<input type="file" id="csv" accept=".csv,text/csv" class="hidden"></label>`;
  if (s.rows) {
    body += `<section class="card" style="padding:16px;display:flex;flex-direction:column;gap:6px;background:var(--bg)">
      <span><b>${s.rows.length.toLocaleString("ru-RU")}</b> записей · ${s.from.split("-").reverse().join(".")} — ${s.to.split("-").reverse().join(".")}</span>
      <span class="small muted">Сумма: ${fmt(s.total)}</span>
      ${s.newAccounts.length ? `<span class="small muted">Будут созданы архивные счета: ${s.newAccounts.map(esc).join(', ')}</span>` : ''}
      ${s.newCats.length ? `<span class="small muted">Будут созданы архивные категории: ${s.newCats.map(esc).join(', ')}</span>` : ''}
    </section>
    ${s.done ? `<span class="plus">Готово: загружено ${s.done.toLocaleString('ru-RU')} записей.</span>`
      : `<button class="btn" data-import ${state.busy ? 'disabled' : ''}>${state.busy ? `Загрузка… ${s.progress || 0}` : 'Импортировать'}</button>`}`;
  }
  if (s.error) body += `<span class="minus small">${esc(s.error)}</span>`;
  return `<div class="screen"><main class="content">
    <div class="topbar"><button class="link" data-back>‹ Назад</button><span class="title">Импорт</span><span></span></div>${body}</main></div>`;
}

// ---------- sheets
function sheetView() {
  const s = state.sheet;
  if (!s) return '';
  let inner = '';
  if (s.type === 'reconcile') {
    const a = byId(accs(), s.accountId);
    const bal = accountBalance(a, spentByAccount(state.data.ops));
    const rates = ratesWithGaps();
    inner = `<div class="row">${accTile(a, 40)}<div style="display:flex;flex-direction:column"><span style="font-size:20px;font-weight:700">${esc(a.name)}</span></div></div>
      <div class="row" style="align-items:flex-start;justify-content:space-between;font-size:15px"><span class="muted">Сейчас в приложении</span>
        <span class="amt-col"><span class="amt">${fmt(bal, a.currency)}</span>${a.currency !== 'GEL' && rates[a.currency] ? `<span class="xs muted">${fmt(toGel(bal, a.currency, rates))}</span>` : ''}</span></div>
      <div class="field"><span class="lbl">Фактический остаток, ${symbol(a.currency)}</span>
        ${kpField('actual', { placeholder: String(bal).replace('.', ',') })}</div>
      <button class="toggle-row" data-acckind role="switch" aria-checked="${a.kind === 'free'}">
        <span class="grow" style="display:flex;flex-direction:column;text-align:left"><span style="font-size:16px">Учитывать в общем балансе</span>
        <span class="xs muted">«Свободных всего» и дневной лимит</span></span>
        <span class="switch ${a.kind === 'free' ? 'on' : ''}" aria-hidden="true"></span></button>
      <div class="two"><button class="btn light" data-close>Отмена</button><button class="btn" data-reconcile-save>Сохранить</button></div>`;
  }
  if (s.type === 'account') {
    inner = `<h2>Счёт</h2><section class="list" style="padding:0">${accs().filter((a) => !a.archived).map((a) =>
      `<button class="item" data-pickacc="${a.id}">${accTile(a)}<span class="grow">${esc(a.name)}</span><span class="small muted">${a.currency}</span>${a.id === state.form.accountId ? '✓' : ''}</button>`).join('')}</section>`;
  }
  if (s.type === 'currency') {
    const cur = s.for === 'goal' ? s.draft.currency : state.form.currency;
    inner = `<h2>Валюта</h2><div class="cur-list">${ALL_CURRENCIES.map((c) => `<button class="chip ${c === cur ? 'on' : ''}" data-pickcur="${c}">${c}</button>`).join('')}</div>`;
  }
  if (s.type === 'goal') {
    const d = s.draft;
    const quick = QUICK_CURRENCIES.includes(d.currency) ? QUICK_CURRENCIES : [...QUICK_CURRENCIES, d.currency];
    inner = `<h2>${s.id ? 'Цель' : 'Новая цель'}</h2>
      <div class="field"><label for="gname">Название</label><input id="gname" value="${esc(d.name)}" maxlength="60"></div>
      <div class="field"><span class="lbl">Валюта цели</span><div class="chips">${quick.map((c) => `<button class="chip ${c === d.currency ? 'on' : ''}" data-gcur="${c}">${c}</button>`).join('')}<button class="chip muted" data-gcur="more">Ещё…</button></div></div>
      <div class="field"><span class="lbl">Накоплено, ${symbol(d.currency)}</span>${kpField('gsaved')}</div>
      <div class="field"><span class="lbl">Цель, ${symbol(d.currency)}</span>${kpField('gtarget')}</div>

      <div class="two"><button class="btn light" data-close>Отмена</button><button class="btn" data-goal-save>Сохранить</button></div>
      ${s.id ? '<button class="btn danger" data-goal-del>Удалить цель</button>' : ''}`;
  }
  if (s.type === 'category') {
    const d = s.draft;
    if (s.id && !state.full) ensureFull();
    const used = s.id && (!state.full || state.data.ops.some((o) => o.category_id === s.id));
    inner = `<h2>${s.id ? 'Категория' : 'Новая категория'}</h2>
      <div class="row">${catTile(d, 48)}<div class="field grow"><label for="cname">Название</label><input id="cname" value="${esc(d.name)}" maxlength="40"></div></div>
      <div class="field"><span class="lbl">Иконка</span><div class="icon-pick">${CATEGORY_ICONS.map((i) => `<button class="${i === d.icon ? 'on' : ''}" data-cicon="${i}" aria-label="${i}">${catTile({ ...d, icon: i }, 40)}</button>`).join('')}</div></div>
      <div class="field"><span class="lbl">Цвет</span><div class="color-pick">${PALETTE.map(([bg, fg], i) => `<button class="${bg === d.tile_bg ? 'on' : ''}" style="background:radial-gradient(circle, ${fg} 0 6px, ${bg} 7px)" data-ccolor="${i}" aria-label="Цвет ${i + 1}"></button>`).join('')}</div></div>
      <div class="two"><button class="btn light" data-close>Отмена</button><button class="btn" data-cat-save>Сохранить</button></div>
      ${s.id ? (d.archived ? '<button class="btn light" data-cat-unarchive>Вернуть из архива</button>'
        : used ? '<button class="btn danger" data-cat-archive>Убрать в архив</button>' : '<button class="btn danger" data-cat-delete>Удалить категорию</button>') : ''}`;
  }
  // The keypad docks at the bottom of the screen like a keyboard; the sheet makes room above it.
  return `<div class="overlay" data-close-overlay><div class="sheet ${state.kp ? 'with-kp' : ''}" role="dialog" aria-modal="true"><div class="grabber"></div>${inner}</div></div>${keypad()}`;
}

function loginView() {
  const l = state.login;
  return `<div class="center-screen"><form class="login" id="loginform">
    <img class="logo" src="icons/app-180.png" alt="">
    <div style="text-align:center;font-size:17px;font-weight:600;margin-top:-8px">Kisa</div>
    <div style="text-align:center;font-size:22px;font-weight:700">${l.mode === 'in' ? 'Вход' : 'Создать аккаунт'}</div>
    <div class="field"><label for="email">Эл. почта</label><input id="email" type="email" autocomplete="email" required></div>
    <div class="field"><label for="pw">Пароль</label><input id="pw" type="password" autocomplete="${l.mode === 'in' ? 'current-password' : 'new-password'}" minlength="8" required></div>
    ${l.error ? `<span class="minus small">${esc(l.error)}</span>` : ''}${l.info ? `<span class="plus small">${esc(l.info)}</span>` : ''}
    <button class="btn" type="submit" ${state.busy ? 'disabled' : ''}>${l.mode === 'in' ? 'Войти' : 'Создать'}</button>
    <button class="btn light" type="button" data-loginmode>${l.mode === 'in' ? 'Нет аккаунта? Создать' : 'Уже есть аккаунт? Войти'}</button>
  </form></div>`;
}

// ---------------------------------------------------------------- render
let sortable = null;
function render() {
  if (state.phase === 'loading') { if (!app.querySelector('.skeleton')) app.innerHTML = skeleton; return; }
  if (state.phase === 'login') { app.innerHTML = loginView() + (state.toast ? `<div class="toast">${esc(state.toast)}</div>` : ''); return; }
  const [r] = route();
  let html;
  if (r === 'add' || r === 'edit') html = state.form ? addView() : homeView();
  else if (r === 'history') html = historyView();
  else if (r === 'stats') { if (!state.full) ensureFull(); html = state.full ? statsView() : statsLoadingView(); }
  else if (r === 'fund') html = fundView();
  else if (r === 'categories') html = categoriesView();
  else if (r === 'import') html = importView();
  else html = homeView();
  const scroll = window.scrollY;
  const sheetScroll = app.querySelector('.sheet')?.scrollTop || 0;
  const focusId = document.activeElement?.id;
  app.innerHTML = html + sheetView() + (state.toast ? `<div class="toast" role="status">${esc(state.toast)}</div>` : '');
  window.scrollTo(0, scroll);
  const sheet = app.querySelector('.sheet');
  if (sheet) {
    sheet.scrollTop = sheetScroll;
    const f = sheet.querySelector('.kp-field.on');
    if (f && render.kp !== state.kp) f.scrollIntoView({ block: 'nearest' });
  }
  render.kp = state.kp;
  if (focusId) { const el = document.getElementById(focusId); if (el && el.tagName === 'INPUT' && el.type !== 'file' && el.type !== 'date') { el.focus(); const v = el.value; el.value = ''; el.value = v; } }
  if (r === 'categories') setupSortable();
}

function setupSortable() {
  const el = document.getElementById('catlist');
  if (!el) return;
  sortable?.destroy();
  sortable = Sortable.create(el, {
    handle: '.handle', animation: 150,
    onEnd: () => {
      const ids = [...el.querySelectorAll('[data-id]')].map((n) => n.dataset.id);
      guard(async () => {
        await Promise.all(ids.map((id, i) => {
          const c = byId(cats(), id);
          if (c.sort_order === i + 1) return null;
          c.sort_order = i + 1;
          return db.updateCategory(id, { sort_order: i + 1 });
        }));
        state.data.categories.sort((a, b) => a.sort_order - b.sort_order);
      });
    },
  });
}

// ---------------------------------------------------------------- actions
// Startup loads only the last RECENT_MONTHS months (plus every expense made in the app, which balances need).
// Older history is fetched once, when a screen needs it: Statistics, the end of History, category deletion.
const RECENT_MONTHS = 3;
const recentSince = () => `${addMonths(monthKey(todayIso()), 1 - RECENT_MONTHS)}-01`;
let olderLoading = null;

async function loadData() {
  const since = recentSince();
  const data = await db.loadAll(since);
  // keep the older part already in memory (checked after the await: it may have arrived meanwhile)
  if (state.full) data.ops.push(...state.data.ops.filter((o) => o.date < since && o.is_imported));
  state.data = data;
  state.since = since;
  try { state.rates = await db.rates(todayIso()); } catch { state.rates = {}; }
}
/** Fetch the older history once; re-render when it arrives. */
function ensureFull({ retry = false } = {}) {
  if (retry) state.olderError = false;
  if (state.full || olderLoading || state.olderError) return olderLoading;
  const since = state.since;
  olderLoading = db.loadOlder(since).then((older) => {
    const have = new Set(state.data.ops.map((o) => o.id));
    state.data.ops.push(...older.filter((o) => !have.has(o.id)));
    state.full = true;
  }).catch(() => { state.olderError = true; })
    .finally(() => { olderLoading = null; render(); });
  return olderLoading;
}

async function saveExpense() {
  const f = state.form;
  const amount = evalExpr(f.amount);
  if (!(amount > 0)) throw new Error('Введите сумму');
  const acc = byId(accs(), f.accountId);
  const rates = f.currency === 'GEL' && acc.currency === 'GEL' ? {} : await db.rates(f.date);
  if (f.currency !== 'GEL' && !rates[f.currency]) throw new Error(`Нет курса ${f.currency} на эту дату. Проверьте интернет.`);
  if (acc.currency !== 'GEL' && !rates[acc.currency]) throw new Error(`Нет курса ${acc.currency} на эту дату. Проверьте интернет.`);
  const row = {
    date: f.date, category_id: f.categoryId, account_id: f.accountId, amount, currency: f.currency,
    amount_account: round2(convert(amount, f.currency, acc.currency, rates)),
    amount_gel: round2(toGel(amount, f.currency, rates)),
    note: (f.note || '').trim(),
  };
  if (row.amount_account <= 0) row.amount_account = 0.01;
  if (row.amount_gel <= 0) row.amount_gel = 0.01;
  if (f.id) {
    const saved = await db.updateOp(f.id, row);
    Object.assign(byId(state.data.ops, f.id), saved);
  } else {
    const saved = await db.addOp(row);
    state.data.ops.unshift(saved);
    store.set('lastCurrency', f.currency);
    store.set('lastAccount', f.accountId);
  }
  state.form = null;
  go('home');
}

async function deleteOp(id) {
  await db.deleteOp(id);
  state.data.ops = state.data.ops.filter((o) => o.id !== id);
}

async function prepareImport(file) {
  const text = await file.text();
  const rows = parseCsv(text);
  if (!rows.length || !('category' in rows[0]) || !('account' in rows[0])) throw new Error('Не похоже на history_import.csv');
  const catNames = new Set(cats().map((c) => c.name));
  const accNames = new Set(accs().map((a) => a.name));
  const newCats = [...new Set(rows.map((r) => r.category).filter((n) => !catNames.has(n)))];
  const newAccounts = [...new Set(rows.map((r) => r.account).filter((n) => !accNames.has(n)))];
  const dates = rows.map((r) => r.date).sort();
  state.imp = { rows, newCats, newAccounts, from: dates[0], to: dates[dates.length - 1], total: rows.reduce((s, r) => s + Number(r.amount_gel || r.amount), 0) };
}
async function runImport() {
  const s = state.imp;
  for (const name of s.newAccounts) {
    const kind = /коммунал|credo|запас/i.test(name) ? 'reserve' : 'free';
    state.data.accounts.push(await db.addAccount({ name, currency: 'GEL', kind, archived: true, icon: 'archive', sort_order: 100 }));
  }
  for (const name of s.newCats) {
    state.data.categories.push(await db.addCategory({ name, icon: 'default', tile_bg: '#EEEEF0', tile_fg: '#48484A', sort_order: 100, archived: true }));
  }
  const catId = Object.fromEntries(cats().map((c) => [c.name, c.id]));
  const accId = Object.fromEntries(accs().map((a) => [a.name, a.id]));
  const out = s.rows.map((r) => ({
    id: r.id, date: r.date, category_id: catId[r.category], account_id: accId[r.account],
    amount: Number(r.amount), currency: r.currency || 'GEL', amount_account: Number(r.amount_gel || r.amount),
    amount_gel: Number(r.amount_gel || r.amount), note: r.note || '', is_imported: true,
    source: r.source || 'import', seq: r.seq ? Number(r.seq) : null,
  }));
  await db.importHistory(out, (n) => { s.progress = n; render(); });
  s.done = out.length;
  state.full = false; // imported rows may be old: fetch the older part again when needed
  await loadData();
}

// ---------------------------------------------------------------- events
app.addEventListener('click', (e) => {
  const t = e.target.closest('button, [data-close-overlay], label');
  if (!t) return;
  const d = t.dataset;

  // calculator keypad
  if (d.key) {
    if (d.key === 'done') kpCommit();
    else kpSet(state.kp, kpInput(kpGet(state.kp), d.key, state.kpFresh));
    state.kpFresh = false;
    render(); return;
  }
  if (d.kp) { if (state.kp !== d.kp) { readGoalDraft(); kpCommit(); state.kp = d.kp; state.kpFresh = !!kpGet(d.kp); } render(); return; }

  if (d.closeOverlay !== undefined) { if (e.target === t) { state.sheet = null; state.kp = null; render(); } return; }
  if (d.close !== undefined) { state.sheet = null; state.kp = null; render(); return; }
  if (d.go) { if (d.go === 'add') state.form = newForm(); go(d.go); return; }
  if (d.back !== undefined) { state.form = null; if (history.length > 1) history.back(); else go('home'); return; }

  // login
  if (d.loginmode !== undefined) { state.login = { mode: state.login.mode === 'in' ? 'up' : 'in', error: '', info: '' }; render(); return; }

  // home
  if (d.reconcile) {
    const a = byId(accs(), d.reconcile);
    const actual = kpFromNumber(accountBalance(a, spentByAccount(state.data.ops)));
    state.sheet = { type: 'reconcile', accountId: d.reconcile, actual };
    state.kp = 'actual'; state.kpFresh = true;
    render(); return;
  }
  if (d.acckind !== undefined) {
    const a = byId(accs(), state.sheet.accountId);
    guard(async () => {
      Object.assign(a, await db.updateAccount(a.id, { kind: a.kind === 'free' ? 'reserve' : 'free' }));
    });
    return;
  }
  if (d.reconcileSave !== undefined) {
    const a = byId(accs(), state.sheet.accountId);
    const raw = state.sheet.actual || '';
    if (!raw) { state.sheet = null; state.kp = null; render(); return; }
    const actual = evalExpr(raw);
    if (actual === null) { toast('Проверьте сумму'); return; }
    guard(async () => {
      const base = reconcileBase(a, actual, spentByAccount(state.data.ops));
      Object.assign(a, await db.updateAccount(a.id, { balance_base: base }));
      state.sheet = null; state.kp = null;
    });
    return;
  }
  if (d.edit) {
    if (t.closest('.swipe')?.classList.contains('open')) { closeSwipes(); return; }
    state.form = newForm(byId(state.data.ops, d.edit)); go(`edit/${d.edit}`); return;
  }
  if (d.del) {
    if (!confirm('Удалить расход?')) return;
    guard(async () => { await deleteOp(d.del); if (state.form?.id === d.del) { state.form = null; go('home'); } });
    return;
  }

  // expense form
  if (d.cur) { state.form.currency = d.cur; render(); return; }
  if (d.cat) { kpCommit(); state.form.categoryId = d.cat; render(); return; }
  if (d.note !== undefined) { state.form.showNote = true; render(); document.getElementById('note')?.focus(); return; }
  if (d.sheet === 'account') { state.sheet = { type: 'account' }; render(); return; }
  if (d.sheet === 'currency') { state.sheet = { type: 'currency', for: 'expense' }; render(); return; }
  if (d.pickacc) { state.form.accountId = d.pickacc; state.sheet = null; render(); return; }
  if (d.pickcur) {
    if (state.sheet.for === 'goal') { state.sheet = state.sheet.back; state.sheet.draft.currency = d.pickcur; }
    else { state.form.currency = d.pickcur; state.sheet = null; }
    render(); return;
  }
  if (d.save !== undefined) { kpCommit(); guard(saveExpense); return; }

  // history
  if (d.more !== undefined) { state.historyLimit += 300; render(); return; }
  if (d.older !== undefined) { if (route()[0] === 'history') state.historyLimit += 300; ensureFull({ retry: true }); render(); return; }

  // stats
  if (d.month) { state.stats.month = addMonths(state.stats.month, Number(d.month)); state.stats.hint = null; render(); return; }
  if (d.free) { state.stats.freeOnly = d.free === '1'; render(); return; }
  if (d.hint) { state.stats.hint = state.stats.hint === d.hint ? null : d.hint; render(); return; }

  // fund
  if (d.goal) {
    const g = d.goal === 'new' ? null : byId(state.data.goals, d.goal);
    state.sheet = { type: 'goal', id: g?.id || null, draft: g
      ? { name: g.name, currency: g.currency, saved: kpFromNumber(Number(g.saved)), target: kpFromNumber(Number(g.target)) }
      : { name: '', currency: 'GEL', saved: '', target: '' } };
    state.kp = null;
    render(); return;
  }
  if (d.gcur) {
    readGoalDraft();
    if (d.gcur === 'more') { kpCommit(); state.sheet = { type: 'currency', for: 'goal', draft: state.sheet.draft, back: state.sheet }; }
    else state.sheet.draft.currency = d.gcur;
    render(); return;
  }
  if (d.goalSave !== undefined) {
    readGoalDraft();
    const g = state.sheet.draft;
    kpCommit();
    const saved = g.saved === '' ? 0 : evalExpr(g.saved), target = g.target === '' ? 0 : evalExpr(g.target);
    if (!g.name.trim()) { toast('Введите название'); return; }
    if (!Number.isFinite(saved) || !Number.isFinite(target) || saved < 0 || target < 0) { toast('Проверьте суммы'); return; }
    const row = { name: g.name.trim(), currency: g.currency, saved, target };
    guard(async () => {
      if (state.sheet.id) Object.assign(byId(state.data.goals, state.sheet.id), await db.updateGoal(state.sheet.id, row));
      else state.data.goals.push(await db.addGoal({ ...row, sort_order: state.data.goals.length + 1 }));
      state.sheet = null; state.kp = null;
    });
    return;
  }
  if (d.goalDel !== undefined) {
    if (!confirm('Удалить цель?')) return;
    guard(async () => { await db.deleteGoal(state.sheet.id); state.data.goals = state.data.goals.filter((g) => g.id !== state.sheet.id); state.sheet = null; });
    return;
  }

  // categories
  if (d.catedit) {
    const c = d.catedit === 'new' ? null : byId(cats(), d.catedit);
    state.sheet = { type: 'category', id: c?.id || null, draft: c ? { ...c } : { name: '', icon: 'default', tile_bg: PALETTE[10][0], tile_fg: PALETTE[10][1] } };
    render(); return;
  }
  if (d.cicon) { readCatDraft(); state.sheet.draft.icon = d.cicon; render(); return; }
  if (d.ccolor) { readCatDraft(); const [bg, fg] = PALETTE[Number(d.ccolor)]; Object.assign(state.sheet.draft, { tile_bg: bg, tile_fg: fg }); render(); return; }
  if (d.catSave !== undefined) {
    readCatDraft();
    const c = state.sheet.draft;
    const name = c.name.trim();
    if (!name) { toast('Введите название'); return; }
    if (cats().some((x) => x.name === name && x.id !== state.sheet.id)) { toast('Такая категория уже есть'); return; }
    const row = { name, icon: c.icon, tile_bg: c.tile_bg, tile_fg: c.tile_fg };
    guard(async () => {
      if (state.sheet.id) Object.assign(byId(cats(), state.sheet.id), await db.updateCategory(state.sheet.id, row));
      else cats().push(await db.addCategory({ ...row, sort_order: cats().filter((x) => !x.archived).length + 1 }));
      state.sheet = null;
    });
    return;
  }
  if (d.catArchive !== undefined || d.catUnarchive !== undefined) {
    const archived = d.catArchive !== undefined;
    guard(async () => { Object.assign(byId(cats(), state.sheet.id), await db.updateCategory(state.sheet.id, { archived })); state.sheet = null; });
    return;
  }
  if (d.catDelete !== undefined) {
    if (!confirm('Удалить категорию?')) return;
    guard(async () => { await db.deleteCategory(state.sheet.id); state.data.categories = cats().filter((c) => c.id !== state.sheet.id); state.sheet = null; });
    return;
  }
  if (d.logout !== undefined) { if (confirm('Выйти из аккаунта?')) db.signOut(); return; }

  // import
  if (d.import !== undefined) { guard(runImport); return; }
});

function readGoalDraft() {
  const g = state.sheet?.draft; if (!g) return;
  const el = document.getElementById('gname'); if (el) g.name = el.value;
}
function readCatDraft() { const el = document.getElementById('cname'); if (el) state.sheet.draft.name = el.value; }

app.addEventListener('input', (e) => {
  const id = e.target.id;
  if (!state.form) return;
  if (id === 'note') state.form.note = e.target.value;
});
app.addEventListener('focusin', (e) => {
  if (state.kp && e.target.matches('input:not([type=date]):not([type=file])')) { kpCommit(); const id = e.target.id; render(); document.getElementById(id)?.focus(); }
});
app.addEventListener('change', (e) => {
  if (e.target.id === 'date' && state.form) { state.form.date = e.target.value || todayIso(); render(); }
  if (e.target.id === 'csv' && e.target.files[0]) {
    const f = e.target.files[0];
    guard(async () => { try { await prepareImport(f); } catch (err) { state.imp = { error: err.message }; } });
  }
});
app.addEventListener('submit', (e) => {
  if (e.target.id !== 'loginform') return;
  e.preventDefault();
  const email = document.getElementById('email').value.trim();
  const pw = document.getElementById('pw').value;
  state.login.error = ''; state.login.info = '';
  guard(async () => {
    try {
      if (state.login.mode === 'in') await db.signIn(email, pw);
      else {
        const r = await db.signUp(email, pw);
        if (r.needsConfirm) state.login = { mode: 'in', error: '', info: 'Аккаунт создан. Подтвердите почту по ссылке из письма, затем войдите.' };
      }
    } catch (err) {
      state.login.error = /Invalid login/i.test(err.message) ? 'Неверная почта или пароль'
        : /Email not confirmed/i.test(err.message) ? 'Почта не подтверждена — откройте ссылку из письма' : err.message;
    }
  });
});

// swipe to delete in history
let sw = null;
function closeSwipes() { app.querySelectorAll('.swipe.open').forEach((s) => { s.classList.remove('open'); s.querySelector('.item').style.transform = ''; }); }
app.addEventListener('touchstart', (e) => {
  const row = e.target.closest('.swipe'); if (!row) return;
  sw = { row, item: row.querySelector('.item'), x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, horiz: null, open: row.classList.contains('open') };
}, { passive: true });
app.addEventListener('touchmove', (e) => {
  if (!sw) return;
  const dx = e.touches[0].clientX - sw.x, dy = e.touches[0].clientY - sw.y;
  if (sw.horiz === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) sw.horiz = Math.abs(dx) > Math.abs(dy);
  if (!sw.horiz) return;
  sw.dx = dx;
  const x = Math.max(-88, Math.min(0, (sw.open ? -88 : 0) + dx));
  sw.item.style.transition = 'none'; sw.item.style.transform = `translateX(${x}px)`;
}, { passive: true });
app.addEventListener('touchend', () => {
  if (!sw) return;
  sw.item.style.transition = '';
  if (sw.horiz) {
    const open = (sw.open ? -88 : 0) + sw.dx < -44;
    closeSwipes();
    if (open) { sw.row.classList.add('open'); sw.item.style.transform = 'translateX(-88px)'; }
    else sw.item.style.transform = '';
    const block = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    sw.item.addEventListener('click', block, { capture: true, once: true });
    setTimeout(() => sw?.item.removeEventListener('click', block, { capture: true }), 350);
  }
  sw = null;
});

window.addEventListener('hashchange', () => {
  const [r, id] = route();
  if (r === 'add' && !state.form) state.form = newForm();
  state.kp = r === 'add' ? 'amount' : null;
  if (r === 'edit' && (!state.form || state.form.id !== id)) { const o = byId(state.data.ops, id); state.form = o ? newForm(o) : null; if (!o) go('home'); }
  if (r !== 'add' && r !== 'edit') state.form = null;
  if (r !== 'import') state.imp = null;
  state.sheet = null;
  render();
  if (!['history', 'stats'].includes(r)) window.scrollTo(0, 0);
});

// ---------------------------------------------------------------- start
let entering = null;
function enter() { return (entering ??= doEnter().finally(() => { entering = null; })); }
async function doEnter() {
  state.phase = 'loading'; render();
  try {
    await db.ensureDefaults();
    await loadData();
    state.phase = 'ready';
    const [r, id] = route();
    if (r === 'add') { state.form = newForm(); state.kp = 'amount'; }
    if (r === 'edit') { const o = byId(state.data.ops, id); state.form = o ? newForm(o) : null; }
  } catch (e) {
    console.error(e);
    state.phase = 'login'; state.login.error = `Не удалось загрузить данные: ${e.message}`;
  }
  render();
}
db.onAuth((session) => {
  if (session && state.phase === 'login') enter();
  if (!session && state.phase === 'ready') { state.phase = 'login'; state.data = { accounts: [], categories: [], ops: [], goals: [] }; render(); }
});
(async () => {
  render();
  const session = await db.session().catch(() => null);
  if (session) await enter(); else { state.phase = 'login'; render(); }
})();
// When the app comes back: refresh data ("today" may have changed) and pick up a newly published version.
const currentBuild = document.querySelector('script[type=module][src*="assets/"]')?.getAttribute('src');
async function checkForUpdate() {
  if (!currentBuild || state.form || state.sheet) return;
  try {
    const html = await (await fetch(`./index.html?t=${Date.now()}`, { cache: 'no-store' })).text();
    const latest = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1];
    if (latest && latest !== currentBuild) location.reload();
  } catch { /* offline: keep the current version */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  checkForUpdate();
  if (state.phase === 'ready') guard(loadData);
});
checkForUpdate();
