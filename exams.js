// 📅 Ημερολόγιο διαγωνισμάτων του σχολείου, από την Πύλη.
// Δείχνει τις δηλώσεις όλων των τμημάτων και επιτρέπει δήλωση νέου διαγωνίσματος, με τους ίδιους κανόνες με την Πύλη
// (για το ίδιο τμήμα: το πολύ 1 ωριαία την ημέρα και 3 την εβδομάδα· τα ολιγόλεπτα τεστ δεν μετρούν).
// Δεν στέλνεται και δεν έρχεται τίποτα για μαθητές.
import { $, $$, h, today, fmtDate, dayName, toast } from './util.js';
import { portalApi, connected, portalOf, sync } from './portal.js';

const DAYS = ['', 'Δευτέρα', 'Τρίτη', 'Τετάρτη', 'Πέμπτη', 'Παρασκευή'];
const wd = d => new Date(d + 'T12:00').getDay();                 // 1 = Δευτέρα … 5 = Παρασκευή
const addDays = (d, n) => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('sv-SE'); };
const monday = d => { const w = wd(d); return addDays(d, w === 0 ? 1 : w === 6 ? 2 : 1 - w); };   // Σαββατοκύριακο → η επόμενη εβδομάδα
const yearStart = () => { const t = today(); const y = +t.slice(0, 4) - (+t.slice(5, 7) < 9 ? 1 : 0); return `${y}-09-01`; };
const short = d => fmtDate(d).slice(0, 5);

// ίδιος κανόνας με την Πύλη: τμήματα με κοινούς μαθητές (ίδια τάξη, και ένα από τα δύο ολόκληρο τμήμα ή ίδια ομάδα)
const clsOf = s => s.trim().split(/[-.]/)[0].trim();
const whole = s => !s.includes('.');
const overlap = (a, b) => a.split(',').some(x => b.split(',').some(y => {
  x = x.trim(); y = y.trim();
  return clsOf(x) === clsOf(y) && (whole(x) || whole(y) || x === y);
}));

async function load(S, persist, force) {
  const P = portalOf(S);
  if (!force && P.exCal && Date.now() - (P.exCal.at || 0) < 60 * 1000) return P.exCal;
  const j = await portalApi(S, `exams&from=${yearStart()}`);
  P.exCal = { at: Date.now(), items: j.items, rows: j.rows, closed: j.closed, direction: j.direction, moved: j.moved || [] };
  persist();
  return P.exCal;
}

export async function viewExams(ctx) {
  const { S, persist, UI, goSettings } = ctx;
  const main = $('#main');
  if (!connected(S) && !portalOf(S).exCal) {
    main.innerHTML = `<div class="card"><h2>📅 Ημερολόγιο διαγωνισμάτων</h2><p>Για το ημερολόγιο χρειάζεται σύνδεση με την Πύλη.</p><p><button class="primary" id="goConn">Σύνδεση με την Πύλη</button></p></div>`;
    $('#goConn').onclick = goSettings; return;
  }
  UI.exWeek ||= monday(today());
  UI.exMode ||= 'week';
  if (UI.exAll === undefined) UI.exAll = true;
  if (!portalOf(S).exCal) main.innerHTML = '<div class="card"><p class="muted">Φόρτωση…</p></div>';
  let C, offline = '';
  try { C = connected(S) ? await load(S, persist, UI.exReload) : portalOf(S).exCal; }
  catch (e) { C = portalOf(S).exCal; offline = e.message; if (!C) { main.innerHTML = `<div class="card"><p class="warn">${h(e.message)}</p></div>`; return; } }
  UI.exReload = false;
  draw(ctx, C, offline);
}

function line(e, withDate) {
  const past = e.d < today();
  return `<li class="ex-i ${e.mine ? 'mine' : ''} ${past ? 'past' : ''}">
    ${withDate ? `<span class="ex-d">${h(dayName(e.d).slice(0, 3))} ${short(e.d)}</span>` : ''}
    ${e.period ? `<span class="ex-p">${e.period}η</span>` : '<span class="ex-p">—</span>'}
    <span class="grow"><b>${h(e.secs)}</b> ${h(e.subject)}
      <span class="muted small">· ${e.kind === 'test' ? 'ολιγόλεπτο τεστ' : 'ωριαία'}${e.teacher ? ' · ' + h(e.teacher) : ''}${e.note ? ' · ' + h(e.note) : ''}</span></span>
    ${e.can_del && !past ? `<button class="ghost exDel" data-id="${e.id}" title="Διαγραφή δήλωσης" aria-label="Διαγραφή δήλωσης">🗑</button>` : ''}
  </li>`;
}

// διαγωνίσματα που δεν ταιριάζουν πια με νέο ωρολόγιο: πρόταση νέας ημερομηνίας, ο εκπαιδευτικός αποφασίζει
const pLabel = (d, p) => `${dayName(d)} ${short(d)}${p ? `, ${p}η ώρα` : ''}`;
function movedHtml(C) {
  return (C.moved || []).map(m => `<div class="card ask ex-mv" data-id="${m.id}">
    <h2>${m.closed ? 'Κλειστή ημέρα' : 'Νέο ωρολόγιο'} · διαγώνισμα</h2>
    <p><b>${h(m.secs)}</b> · ${h(m.subject)} <span class="muted small">(${m.kind === 'test' ? 'τεστ' : 'ωριαία'})</span><br>
      Δηλωμένο: <b>${h(pLabel(m.d, m.period))}</b></p>
    <p class="small warn">${h(m.why)}</p>
    ${m.sug ? `<p>Πρόταση: <b>${h(pLabel(m.sug.d, m.sug.period))}</b></p>` : '<p class="small">Δεν βρέθηκε ελεύθερη ώρα του μαθήματος τις επόμενες εβδομάδες· διαλέξτε ημερομηνία.</p>'}
    <p class="row">${m.sug ? `<button class="primary mvGo" data-d="${m.sug.d}" data-p="${m.sug.period}">Μετακίνηση εκεί</button>` : ''}
      <button class="mvOther">Άλλη ημερομηνία</button>${m.closed ? '' : '<button class="ghost mvKeep">Το κρατάω</button>'}</p>
    <div class="row mvForm" hidden>
      <label class="grow">Ημερομηνία <input type="date" class="mvD" min="${today()}"></label>
      <label class="grow">Ώρα <select class="mvP"><option value="">—</option>${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}">${n}η</option>`).join('')}</select></label>
      <button class="primary mvSet">Μετακίνηση</button>
    </div>
    <p class="small mvMsg" aria-live="polite"></p>
  </div>`).join('');
}
function bindMoved(ctx, C, again) {
  const { S, persist } = ctx;
  $$('.ex-mv').forEach(card => {
    const m = (C.moved || []).find(x => String(x.id) === card.dataset.id); if (!m) return;
    const msg = card.querySelector('.mvMsg');
    const act = async (a, body, btn) => {
      btn.disabled = true; msg.className = 'small mvMsg'; msg.textContent = '';
      try {
        let r;
        try { r = await portalApi(S, a, { method: 'POST', body: { id: m.id, ...body } }); }
        catch (err) {
          if (err.code === 'rule' && C.direction && confirm(err.message + '\n\nΩς Διεύθυνση, να γίνει παρ’ όλα αυτά;')) r = await portalApi(S, a, { method: 'POST', body: { id: m.id, ...body, force: 1 } });
          else throw err;
        }
        toast(r.message || 'Έγινε.');
        ctx.UI.exReload = true; if (body.d) ctx.UI.exWeek = monday(body.d);
        await again(); sync(S, persist).catch(() => {});
      } catch (err) { msg.className = 'small mvMsg warn'; msg.textContent = err.message; btn.disabled = false; }
    };
    const go = card.querySelector('.mvGo');
    if (go) go.onclick = () => act('exam_move', { d: go.dataset.d, period: +go.dataset.p || 0 }, go);
    if (card.querySelector('.mvKeep')) card.querySelector('.mvKeep').onclick = e => act('exam_keep', {}, e.target);
    card.querySelector('.mvOther').onclick = () => { const f = card.querySelector('.mvForm'); f.hidden = !f.hidden; };
    const dIn = card.querySelector('.mvD'), pIn = card.querySelector('.mvP');
    dIn.onchange = () => {
      const r = C.rows.find(x => x.k === m.subject + '|' + m.secs); const w = dIn.value ? wd(dIn.value) : 0;
      const ps = r?.per[String(w)] || [];
      if (ps.length) pIn.value = String(ps[0]);
      msg.className = 'small mvMsg'; msg.textContent = !dIn.value ? '' : C.closed[dIn.value] ? `Κλειστό: ${C.closed[dIn.value]}.` : ps.length ? `Την ${DAYS[w] || ''} έχετε το τμήμα την ${ps.map(p => p + 'η').join(', ')} ώρα.` : 'Αυτή την ημέρα δεν έχετε το τμήμα στο νέο πρόγραμμα.';
    };
    card.querySelector('.mvSet').onclick = e => { if (!dIn.value) { dIn.focus(); return; } act('exam_move', { d: dIn.value, period: +pIn.value || 0 }, e.target); };
  });
}

function draw(ctx, C, offline) {
  const { S, persist, UI } = ctx;
  const P = portalOf(S);
  const main = $('#main');
  const t = today();
  const vis = C.items.filter(e => UI.exAll || e.mine);
  const mon = UI.exWeek, fri = addDays(mon, 4);
  const myRows = C.rows.filter(r => r.mine);
  const otherRows = C.rows.filter(r => !r.mine);

  let body;
  if (UI.exMode === 'week') {
    body = [1, 2, 3, 4, 5].map(i => {
      const d = addDays(mon, i - 1);
      const list = vis.filter(e => e.d === d);
      return `<div class="ex-day ${d === t ? 'tod' : ''}"><div class="ex-dh"><b>${DAYS[i]}</b> <span class="muted">${short(d)}</span></div>
        ${C.closed[d] ? `<p class="muted small">${h(C.closed[d])} · κλειστό</p>`
          : list.length ? `<ul class="plain">${list.map(e => line(e, false)).join('')}</ul>` : '<p class="muted small">—</p>'}</div>`;
    }).join('');
  } else {
    const up = vis.filter(e => e.d >= t);
    const byM = {};
    for (const e of up) (byM[e.d.slice(0, 7)] ||= []).push(e);
    body = up.length ? Object.entries(byM).map(([m, list]) => `<h3 class="ex-m">${new Date(m + '-15').toLocaleDateString('el-GR', { month: 'long', year: 'numeric' })}</h3>
      <ul class="plain">${list.map(e => line(e, true)).join('')}</ul>`).join('') : '<p class="muted">Δεν υπάρχουν επόμενα διαγωνίσματα.</p>';
  }
  const opt = r => `<option value="${h(r.k)}">${h(r.secs)} · ${h(r.subject)}</option>`;

  main.innerHTML = `
    ${connected(S) ? movedHtml(C) : ''}
    <div class="card">
      <h2>📅 Ημερολόγιο διαγωνισμάτων</h2>
      ${offline ? `<p class="warn small">${h(offline)} Δείχνονται τα τελευταία στοιχεία.</p>` : ''}
      <div class="row ex-bar">
        <span class="seg"><button class="${UI.exMode === 'week' ? 'on' : ''}" data-m="week">Εβδομάδα</button><button class="${UI.exMode === 'list' ? 'on' : ''}" data-m="list">Όλα τα επόμενα</button></span>
        <label class="inline small"><input type="checkbox" id="exAll" ${UI.exAll ? 'checked' : ''}> όλα τα τμήματα</label>
      </div>
      ${UI.exMode === 'week' ? `<div class="td-head"><button class="ghost" id="wPrev" aria-label="Προηγούμενη εβδομάδα">‹</button>
        <div class="center"><b>${short(mon)} – ${short(fri)}</b>${mon !== monday(t) ? ' <button class="link" id="wNow">σήμερα</button>' : ''}</div>
        <button class="ghost" id="wNext" aria-label="Επόμενη εβδομάδα">›</button></div>` : ''}
      ${body}
    </div>
    ${connected(S) ? `<div class="card">
      <details id="exNew" ${UI.exOpen ? 'open' : ''}><summary class="primary-sum">＋ Δήλωση διαγωνίσματος</summary>
      ${C.rows.length ? `<form id="exF">
        <label>Τμήμα και μάθημα <select name="row" required>
          <option value="">— διαλέξτε —</option>
          ${otherRows.length ? `<optgroup label="Τα μαθήματά μου">${myRows.map(opt).join('')}</optgroup><optgroup label="Όλα (Διεύθυνση)">${otherRows.map(opt).join('')}</optgroup>` : myRows.map(opt).join('')}
        </select></label>
        <div class="row">
          <label class="grow">Ημερομηνία <input type="date" name="d" min="${C.direction ? '' : t}" required></label>
          <label class="grow">Ώρα <select name="period"><option value="">—</option>${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}">${n}η</option>`).join('')}</select></label>
        </div>
        <label>Είδος <select name="kind"><option value="h">Ωριαία γραπτή δοκιμασία</option><option value="s">Ολιγόλεπτο τεστ</option></select></label>
        <label>Σημείωση (προαιρετικά) <input name="note" maxlength="200" placeholder="π.χ. κεφάλαια 1–3"></label>
        <p id="exHint" class="small" aria-live="polite"></p>
        <button class="primary" id="exGo">Δήλωση στην Πύλη</button>
        <p class="muted small">Για το ίδιο τμήμα: το πολύ 1 ωριαία την ημέρα και 3 την εβδομάδα. Τα ολιγόλεπτα τεστ δεν μετρούν στο όριο.</p>
      </form>` : '<p class="muted">Δεν βρέθηκαν τα μαθήματά σας στο ωρολόγιο πρόγραμμα της Πύλης.</p>'}
      </details></div>` : ''}
    <p class="muted small center">${P.exCal?.at ? 'Ενημέρωση ' + new Date(P.exCal.at).toLocaleString('el-GR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}
      ${connected(S) ? ' · <button class="link" id="exRe">Ανανέωση</button>' : ''}</p>`;

  const again = () => viewExams(ctx);
  bindMoved(ctx, C, again);
  $$('.seg button[data-m]').forEach(b => b.onclick = () => { UI.exMode = b.dataset.m; draw(ctx, C, offline); });
  $('#exAll').onchange = e => { UI.exAll = e.target.checked; draw(ctx, C, offline); };
  if ($('#wPrev')) {
    $('#wPrev').onclick = () => { UI.exWeek = addDays(mon, -7); draw(ctx, C, offline); };
    $('#wNext').onclick = () => { UI.exWeek = addDays(mon, 7); draw(ctx, C, offline); };
    if ($('#wNow')) $('#wNow').onclick = () => { UI.exWeek = monday(t); draw(ctx, C, offline); };
  }
  if ($('#exRe')) $('#exRe').onclick = () => { UI.exReload = true; again(); };
  if ($('#exNew')) $('#exNew').ontoggle = e => { UI.exOpen = e.target.open; };

  $$('.exDel').forEach(b => b.onclick = async () => {
    const e = C.items.find(x => String(x.id) === b.dataset.id);
    if (!e || !confirm(`Διαγραφή της δήλωσης;\n${e.secs} · ${e.subject} · ${dayName(e.d)} ${short(e.d)}`)) return;
    b.disabled = true;
    try {
      const r = await portalApi(S, 'exam_del', { method: 'POST', body: { id: e.id } });
      toast(r.message || 'Διαγράφηκε.');
      UI.exReload = true; await again(); sync(S, persist).catch(() => {});
    } catch (err) { toast(err.message, 'err'); b.disabled = false; }
  });

  const f = $('#exF');
  if (!f) return;
  const hint = () => {
    const r = C.rows.find(x => x.k === f.row.value), d = f.d.value, out = $('#exHint');
    out.className = 'small'; out.textContent = '';
    if (!r || !d) return;
    const w = wd(d);
    if (w === 0 || w === 6) { out.className = 'small warn'; out.textContent = 'Η ημερομηνία είναι Σαββατοκύριακο.'; return; }
    if (C.closed[d]) { out.className = 'small warn'; out.textContent = `Το σχολείο είναι κλειστό (${C.closed[d]}).`; return; }
    const ps = r.per[String(w)] || [];
    if (ps.length && (!f.period.value || !ps.includes(+f.period.value))) f.period.value = String(ps[0]);
    const msgs = [ps.length ? `Την ${DAYS[w]} έχετε το τμήμα την ${ps.map(p => p + 'η').join(', ')} ώρα.` : `Την ${DAYS[w]} δεν έχετε μάθημα σε αυτό το τμήμα.`];
    if (f.kind.value === 'h') {
      const m = monday(d), fr = addDays(m, 4);
      const wk = C.items.filter(e => e.kind === 'exam' && e.d >= m && e.d <= fr && overlap(r.secs, e.secs));
      const dy = wk.filter(e => e.d === d);
      if (dy.length) { out.className = 'small warn'; msgs.push(`Την ίδια ημέρα υπάρχει ήδη: ${dy.map(e => e.secs + ' ' + e.subject).join('; ')}.`); }
      else if (wk.length >= 3) { out.className = 'small warn'; msgs.push(`Την εβδομάδα έχουν ήδη δηλωθεί ${wk.length} ωριαίες (όριο 3).`); }
      else msgs.push(`Ωριαίες αυτή την εβδομάδα για το τμήμα: ${wk.length} από 3.`);
    }
    out.textContent = msgs.join(' ');
  };
  f.row.onchange = hint; f.d.onchange = hint; f.kind.onchange = hint; f.d.oninput = hint;
  f.onsubmit = async ev => {
    ev.preventDefault();
    const body = { row: f.row.value, d: f.d.value, period: +f.period.value || 0, kind: f.kind.value, note: f.note.value.trim() };
    const btn = $('#exGo'); btn.disabled = true;
    try {
      let r;
      try { r = await portalApi(S, 'exam_add', { method: 'POST', body }); }
      catch (err) {
        if (err.code === 'rule' && C.direction && confirm(err.message + '\n\nΩς Διεύθυνση, να καταχωρηθεί παρ’ όλα αυτά;')) r = await portalApi(S, 'exam_add', { method: 'POST', body: { ...body, force: 1 } });
        else throw err;
      }
      toast(r.message || 'Δηλώθηκε.');
      UI.exOpen = false; UI.exMode = 'week'; UI.exWeek = monday(body.d); UI.exReload = true;
      await again(); sync(S, persist).catch(() => {});
    } catch (err) { $('#exHint').className = 'small warn'; $('#exHint').textContent = err.message; btn.disabled = false; }
  };
}
