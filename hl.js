// ⏳ Υπόλοιπο ωρών: πόσες ώρες μένουν σε κάθε μάθημα μέχρι το τέλος της χρονιάς ή του Α΄ τετραμήνου.
// Από την Πύλη έρχονται οι ώρες ανά ημέρα του ωρολογίου και οι κλειστές ημέρες (αργίες, περίπατοι)·
// ο υπολογισμός γίνεται εδώ, άρα δουλεύει και χωρίς internet.
import { $, $$, h, today, fmtDate } from './util.js';
import { portalApi, connected, portalOf } from './portal.js';

const short = d => fmtDate(d).slice(0, 5);
const wd = d => new Date(d + 'T12:00').getDay();
const addDays = (d, n) => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('sv-SE'); };

export async function loadHl(S, persist, force) {
  const P = portalOf(S);
  if (!force && P.hl && Date.now() - (P.hl.at || 0) < 10 * 60 * 1000) return P.hl;
  const j = await portalApi(S, 'hours_left');
  P.hl = { at: Date.now(), end: j.end, t1: j.t1_end, closed: j.closed || {}, rows: j.rows || [] };
  persist();
  return P.hl;
}

/** Εργάσιμες ημέρες ανά ημέρα της εβδομάδας από $from έως και $to, και οι κλειστές του διαστήματος */
export function hlCount(H, from, to) {
  const cnt = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, lost = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const w = wd(d); if (w < 1 || w > 5) continue;
    if (H.closed[d]) { lost.push([d, H.closed[d]]); continue; }
    cnt[w]++;
  }
  return { cnt, days: Object.values(cnt).reduce((a, b) => a + b, 0), lost };
}
const leftOf = (r, cnt) => Object.entries(r.byDay).reduce((s, [w, n]) => s + n * (cnt[w] || 0), 0);
/** Ώρες που μένουν για τα μαθήματα του ωρολογίου με αυτά τα κλειδιά («ΜΑΘΗΜΑ|τμήματα»)· null αν δεν είναι γνωστά */
export function hlLeft(S, keys) {
  const H = portalOf(S).hl; if (!H) return null;
  const rs = H.rows.filter(r => keys.includes(r.k)); if (!rs.length) return null;
  const { cnt } = hlCount(H, today(), H.end);
  return { left: rs.reduce((s, r) => s + leftOf(r, cnt), 0), end: H.end };
}

export async function viewHl(ctx) {
  const { S, persist, UI, goSettings } = ctx;
  const main = $('#main');
  if (!connected(S) && !portalOf(S).hl) {
    main.innerHTML = '<div class="card"><h2>⏳ Υπόλοιπο ωρών</h2><p>Χρειάζεται σύνδεση με την Πύλη.</p><p><button class="primary" id="goConn">Σύνδεση</button></p></div>';
    $('#goConn').onclick = goSettings; return;
  }
  if (!portalOf(S).hl) main.innerHTML = '<div class="card"><p class="muted">Φόρτωση…</p></div>';
  let H, offline = '';
  try { H = connected(S) ? await loadHl(S, persist, UI.hlReload) : portalOf(S).hl; }
  catch (e) { H = portalOf(S).hl; offline = e.message; if (!H) { main.innerHTML = `<div class="card"><p class="warn">${h(e.message)}</p></div>`; return; } }
  UI.hlReload = false;
  const t = today();
  const t1ok = H.t1 && H.t1 >= t;
  if (UI.hlTo !== 'end' && UI.hlTo !== 't1') UI.hlTo = 'end';
  if (UI.hlTo === 't1' && !t1ok) UI.hlTo = 'end';
  const to = UI.hlTo === 't1' ? H.t1 : H.end;
  const { cnt, days, lost } = hlCount(H, t, to);
  // κλειστές ημέρες: συνεχόμενες με την ίδια αιτία σε ένα διάστημα
  const groups = [];
  for (const [d, l] of lost) { const g = groups[groups.length - 1]; if (g && g.l === l && hlCount({ closed: {} }, addDays(g.to, 1), addDays(d, -1)).days === 0) g.to = d; else groups.push({ l, from: d, to: d }); }
  const rows = H.rows.map(r => ({ ...r, week: Object.values(r.byDay).reduce((a, b) => a + b, 0), left: leftOf(r, cnt) }));
  const total = rows.reduce((s, r) => s + r.left, 0);
  main.innerHTML = `
    ${offline ? `<p class="warn small">${h(offline)} Δείχνονται τα τελευταία στοιχεία.</p>` : ''}
    <div class="card">
      <h2>⏳ Υπόλοιπο ωρών</h2>
      ${t1ok ? `<p><span class="seg hl-seg"><button data-to="end" class="${UI.hlTo === 'end' ? 'on' : ''}">Όλη η χρονιά</button><button data-to="t1" class="${UI.hlTo === 't1' ? 'on' : ''}">Α΄ τετράμηνο</button></span></p>` : ''}
      <p>Από σήμερα έως και <b>${short(to)}</b> μένουν <b class="hl-big">${days}</b> εργάσιμες ημέρες.</p>
      ${groups.length ? `<details><summary class="small">Κλειστές ημέρες στο διάστημα (${lost.length})</summary><ul class="plain small">${groups.map(g => `<li>${g.from === g.to ? short(g.from) : short(g.from) + '–' + short(g.to)} · ${h(g.l)}</li>`).join('')}</ul></details>` : ''}
    </div>
    <div class="card">
      ${rows.length ? `<table class="hl-t"><thead><tr><th>Τμήμα · μάθημα</th><th class="num">ώρες/εβδ.</th><th class="num">μένουν</th></tr></thead>
        <tbody>${rows.map(r => `<tr><td><b>${h(r.secs)}</b> · ${h(r.subject)}</td><td class="num">${r.week}</td><td class="num"><b>${r.left}</b></td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Σύνολο</td><td class="num">${rows.reduce((s, r) => s + r.week, 0)}</td><td class="num"><b>${total}</b></td></tr></tfoot></table>`
      : '<p class="muted">Δεν βρέθηκαν μαθήματά σας στο ωρολόγιο της Πύλης.</p>'}
      <p class="muted small">Υπολογίζεται από το ωρολόγιο, χωρίς τις αργίες και τους περιπάτους. Δεν λαμβάνει υπόψη αλλαγές ημέρας και απουσίες.
        ${connected(S) ? '<button class="link" id="hlRe">Ανανέωση</button>' : ''}</p>
    </div>`;
  $$('.seg button[data-to]').forEach(b => b.onclick = () => { UI.hlTo = b.dataset.to; viewHl(ctx); });
  if ($('#hlRe')) $('#hlRe').onclick = () => { UI.hlReload = true; viewHl(ctx); };
}
