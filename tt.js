// 🗓 Ωρολόγιο: το πρόγραμμά μου, κάθε τμήματος και κάθε συναδέλφου (το εβδομαδιαίο του aSc, χωρίς τις αλλαγές ημέρας).
// Κρατιέται στη συσκευή και ξανακατεβαίνει μόνο όταν η Πύλη έχει νέο ωρολόγιο· δουλεύει και χωρίς internet.
import { $, $$, h, today } from './util.js';
import { portalApi, connected, portalOf } from './portal.js';

const DN = ['', 'Δευτέρα', 'Τρίτη', 'Τετάρτη', 'Πέμπτη', 'Παρασκευή'];
const DS = ['', 'Δε', 'Τρ', 'Τε', 'Πε', 'Πα'];
const clsOf = s => s.trim().split(/[-.]/)[0].trim();
const mins = t => { const [a, b] = String(t).split(':').map(Number); return a * 60 + (b || 0); };

export async function loadTt(S, persist, force) {
  const P = portalOf(S);
  if (!force && P.tt && Date.now() - (P.tt.at || 0) < 60 * 60 * 1000) return P.tt;
  const j = await portalApi(S, `timetable&v=${encodeURIComponent(P.tt?.v || '')}`);
  if (j.same && P.tt) P.tt.at = Date.now();
  else P.tt = { at: Date.now(), v: j.v, periods: j.periods, classes: j.classes, teachers: j.teachers, cards: j.cards, me: j.me };
  persist();
  return P.tt;
}

export async function viewTt(ctx) {
  const { S, persist, UI, goSettings } = ctx;
  const main = $('#main');
  if (!connected(S) && !portalOf(S).tt) {
    main.innerHTML = '<div class="card"><h2>🗓 Ωρολόγιο</h2><p>Χρειάζεται σύνδεση με την Πύλη.</p><p><button class="primary" id="goConn">Σύνδεση</button></p></div>';
    $('#goConn').onclick = goSettings; return;
  }
  if (!portalOf(S).tt) main.innerHTML = '<div class="card"><p class="muted">Φόρτωση…</p></div>';
  let T, offline = '';
  try { T = connected(S) ? await loadTt(S, persist, UI.ttReload) : portalOf(S).tt; }
  catch (e) { T = portalOf(S).tt; offline = e.message; if (!T) { main.innerHTML = `<div class="card"><p class="warn">${h(e.message)}</p></div>`; return; } }
  UI.ttReload = false;
  draw(ctx, T, offline);
}

function draw(ctx, T, offline) {
  const { S, UI } = ctx;
  const now = new Date(), wdNow = now.getDay(), mNow = now.getHours() * 60 + now.getMinutes();
  const curN = (T.periods.find(p => mins(p.start) <= mNow && mNow < mins(p.end)) || {}).n || 0;
  UI.ttMode ||= T.me ? 'me' : 'cls';
  UI.ttDay ||= wdNow >= 1 && wdNow <= 5 ? wdNow : 1;
  UI.ttShow ||= 'day';
  UI.ttCls ||= T.classes[0] || '';
  UI.ttT ||= T.teachers.find(n => n !== T.me) || '';
  const who = UI.ttMode === 'me' ? T.me : UI.ttMode === 'tch' ? UI.ttT : '';
  const wi = who ? T.teachers.indexOf(who) : -1;
  const mine = c => UI.ttMode === 'cls' ? c.g.split(',').some(x => clsOf(x) === clsOf(UI.ttCls)) : c.t.includes(wi);
  const cards = T.cards.filter(mine);
  const at = (d, n) => cards.filter(c => c.d === d && c.n === n);
  const tn = c => c.t.map(i => T.teachers[i]).join(', ');
  const cell = (c, full) => UI.ttMode === 'cls'
    ? `<b>${h(c.s)}</b>${c.g !== UI.ttCls ? ` <span class="muted">${h(c.g)}</span>` : ''}${full ? `<br><span class="muted small">${h(tn(c))}${c.r ? ' · ' + h(c.r) : ''}</span>` : ''}`
    : `<b>${h(c.g)}</b> · ${h(c.s)}${full && c.r ? `<br><span class="muted small">${h(c.r)}</span>` : ''}`;
  // «τώρα»: για συνάδελφο ή τμήμα, πού είναι αυτή την ώρα
  const nowLine = wdNow >= 1 && wdNow <= 5 && curN && UI.ttMode !== 'me'
    ? (() => { const x = at(wdNow, curN); return `<p class="tt-now">Τώρα (${curN}η ώρα): ${x.length ? x.map(c => cell(c, true)).join(' · ') : '<span class="muted">κενό</span>'}</p>`; })() : '';
  const dayList = d => `<ul class="tt-day">${T.periods.map(p => { const x = at(d, p.n); const isNow = d === wdNow && p.n === curN;
      return `<li class="${isNow ? 'now' : ''} ${x.length ? '' : 'empty'}"><span class="hn">${p.n}η<small>${h(p.start)}–${h(p.end)}</small></span>
        <span class="hs">${x.length ? x.map(c => cell(c, true)).join('<hr>') : '<span class="muted">—</span>'}</span></li>`; }).join('')}</ul>`;
  const week = () => `<div class="scrollx"><table class="tt-week"><thead><tr><th></th>${[1, 2, 3, 4, 5].map(d => `<th class="${d === wdNow ? 'tod' : ''}">${DS[d]}</th>`).join('')}</tr></thead>
      <tbody>${T.periods.map(p => `<tr><th>${p.n}η</th>${[1, 2, 3, 4, 5].map(d => { const x = at(d, p.n);
        return `<td class="${d === wdNow && p.n === curN ? 'now' : ''}">${x.map(c => cell(c, false)).join('<hr>')}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
  const perDay = [1, 2, 3, 4, 5].map(d => new Set(cards.filter(c => c.d === d).map(c => c.n)).size);

  $('#main').innerHTML = `
    ${offline ? `<p class="warn small">${h(offline)} Δείχνεται το αποθηκευμένο ωρολόγιο.</p>` : ''}
    <div class="card">
      <p><span class="seg tt-seg">${T.me ? `<button data-m="me" class="${UI.ttMode === 'me' ? 'on' : ''}">Το δικό μου</button>` : ''}<button data-m="cls" class="${UI.ttMode === 'cls' ? 'on' : ''}">Τμήμα</button><button data-m="tch" class="${UI.ttMode === 'tch' ? 'on' : ''}">Συνάδελφος</button></span></p>
      ${UI.ttMode === 'cls' ? `<label>Τμήμα <select id="ttCls">${T.classes.map(c => `<option ${c === UI.ttCls ? 'selected' : ''}>${h(c)}</option>`).join('')}</select></label>` : ''}
      ${UI.ttMode === 'tch' ? `<label>Συνάδελφος <select id="ttT">${T.teachers.map(n => `<option ${n === UI.ttT ? 'selected' : ''}>${h(n)}</option>`).join('')}</select></label>` : ''}
      ${nowLine}
      ${UI.ttMode !== 'cls' ? `<p class="muted small">${new Set(cards.map(c => c.d + '|' + c.n)).size} ώρες την εβδομάδα · ${perDay.map((n, i) => DS[i + 1] + ' ' + n).join(' · ')}</p>` : ''}
    </div>
    <div class="card">
      <div class="row tt-bar"><span class="seg tt-days">${[1, 2, 3, 4, 5].map(d => `<button data-d="${d}" class="${UI.ttShow === 'day' && UI.ttDay === d ? 'on' : ''}">${DS[d]}</button>`).join('')}<button data-d="w" class="${UI.ttShow === 'week' ? 'on' : ''}">Εβδ.</button></span></div>
      ${UI.ttShow === 'week' ? week() : `<h3>${DN[UI.ttDay]}${UI.ttDay === wdNow ? ' (σήμερα)' : ''}</h3>${dayList(UI.ttDay)}`}
      <p class="muted small">Το εβδομαδιαίο ωρολόγιο, χωρίς τις αλλαγές ημέρας (αυτές φαίνονται στο «Σήμερα»). ${connected(S) ? '<button class="link" id="ttRe">Ανανέωση</button>' : ''}</p>
    </div>`;
  $$('.tt-seg button').forEach(b => b.onclick = () => { UI.ttMode = b.dataset.m; draw(ctx, T, offline); });
  $$('.tt-days button').forEach(b => b.onclick = () => { if (b.dataset.d === 'w') UI.ttShow = 'week'; else { UI.ttShow = 'day'; UI.ttDay = +b.dataset.d; } draw(ctx, T, offline); });
  if ($('#ttCls')) $('#ttCls').onchange = e => { UI.ttCls = e.target.value; draw(ctx, T, offline); };
  if ($('#ttT')) $('#ttT').onchange = e => { UI.ttT = e.target.value; draw(ctx, T, offline); };
  if ($('#ttRe')) $('#ttRe').onclick = () => { UI.ttReload = true; viewTt(ctx); };
}
