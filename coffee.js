// ☕ Coffee corner: θέματα και απαντήσεις μεταξύ συναδέλφων, μέσω της Πύλης.
// Το βλέπουν όλοι οι συνάδελφοι και η Διεύθυνση. Πριν σταλεί οτιδήποτε, τα ονόματα μαθητών
// κρύβονται εδώ, στη συσκευή, με σύγκριση με τους μαθητές του εκπαιδευτικού· δεν φεύγουν ποτέ από τη συσκευή.
import { $, $$, h, toast } from './util.js';
import { portalApi, connected } from './portal.js';

/* ================= απόκρυψη ονομάτων μαθητών ================= */
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/ς/g, 'Σ');
// καταλήξεις κάθε κλίσης: «Παπαδόπουλος» → -ου/-ο/-ε, «Γεωργιάδης» → -η, «Παππάς» → -α (τα θηλυκά δεν κλίνονται)
const DECL = { 'ΟΣ': ['ΟΣ', 'ΟΥ', 'Ο', 'Ε'], 'ΗΣ': ['ΗΣ', 'Η'], 'ΑΣ': ['ΑΣ', 'Α'], 'ΕΣ': ['ΕΣ', 'Ε'], 'ΙΣ': ['ΙΣ', 'Ι'], 'ΥΣ': ['ΥΣ', 'Υ'], 'ΩΣ': ['ΩΣ', 'Ω'] };
/** Μορφές ενός ονόματος σε όλες τις πτώσεις */
function forms(w) {
  const n = norm(w);
  for (const [e, list] of Object.entries(DECL)) if (n.length > e.length + 2 && n.endsWith(e)) return list.map(x => n.slice(0, -e.length) + x);
  return [n];
}
const stem = w => norm(w).replace(/(ΟΣ|ΗΣ|ΑΣ|ΕΣ|ΙΣ|ΥΣ|ΩΣ)$/, '');
const TOKEN = /[A-Za-zΑ-Ωα-ωΆ-Ώά-ώΪΫϊϋΐΰ]+/g;

/** Επιστρέφει { text, hits } — το κείμενο με «[μαθητής]» στη θέση ονομάτων μαθητών */
export function maskStudents(text, students, staffSurnames = []) {
  const staff = new Set(staffSurnames.map(stem));
  const sur = new Set(), first = new Set();   // όλες οι μορφές (πτώσεις) των ονομάτων
  for (const st of students || []) {
    for (const part of String(st.surname || '').split(/[\s-]+/)) if (norm(part).length >= 4 && !staff.has(stem(part))) forms(part).forEach(f => sur.add(f));
    for (const part of String(st.first || '').split(/[\s-]+/)) if (norm(part).length >= 3) forms(part).forEach(f => first.add(f));
  }
  const match = (set, w) => set.has(norm(w));
  const toks = [...String(text).matchAll(TOKEN)].map(m => ({ i: m.index, w: m[0], kind: '' }));
  toks.forEach(t => { if (match(sur, t.w)) t.kind = 'sur'; });
  // μικρό όνομα μόνο δίπλα σε επώνυμο μαθητή (π.χ. «Γιάννης Παπαδόπουλος») — όχι σκέτο «Μαρία»
  toks.forEach((t, k) => { if (!t.kind && match(first, t.w) && (toks[k - 1]?.kind === 'sur' || toks[k + 1]?.kind === 'sur')) t.kind = 'first'; });
  let out = '', pos = 0, hits = 0, prev = false;
  for (const t of toks) {
    if (!t.kind) { prev = false; continue; }
    const gap = text.slice(pos, t.i);
    if (prev && /^\s*$/.test(gap)) { pos = t.i + t.w.length; continue; }   // «Γιάννης Παπαδόπουλος» → ένα «[μαθητής]»
    out += gap + '[μαθητής]'; pos = t.i + t.w.length; hits++; prev = true;
  }
  return { text: out + text.slice(pos), hits };
}

/* ================= οθόνες ================= */
let staffCache = [];
const ago = d => { const t = new Date(String(d).replace(' ', 'T')); return isNaN(t) ? '' : t.toLocaleString('el-GR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };

export async function viewCoffee(ctx) {
  const { S, persist, UI, goSettings } = ctx;
  const main = $('#main');
  if (!connected(S)) {
    main.innerHTML = `<div class="card"><h2>☕ Coffee corner</h2><p>Για το Coffee corner χρειάζεται σύνδεση με την Πύλη.</p><p><button class="primary" id="goConn">Σύνδεση με την Πύλη</button></p></div>`;
    $('#goConn').onclick = goSettings; return;
  }
  if (!S.settings.cfAck) return notice(ctx);
  if (UI.cfTopic) return topicView(ctx, UI.cfTopic);
  main.innerHTML = '<div class="card"><p class="muted">Φόρτωση…</p></div>';
  let L;
  try { L = await portalApi(S, 'cf_list'); } catch (e) { main.innerHTML = `<div class="card"><p class="warn">${h(e.message)}</p></div>`; return; }
  staffCache = L.staff || [];
  main.innerHTML = `
    <div class="card cf-head"><h2>☕ Coffee corner</h2>
      <p class="muted small">Το βλέπουν όλοι οι συνάδελφοι και η Διεύθυνση. Τα ονόματα μαθητών κρύβονται αυτόματα πριν την αποστολή.</p>
      <details id="newT"><summary class="primary-sum">＋ Νέο θέμα</summary>
        <form id="fT"><label>Τίτλος <input name="title" maxlength="150" required></label>
          <label>Κείμενο <textarea name="body" rows="4" maxlength="4000" required></textarea></label>
          <button class="primary">Δημοσίευση</button></form></details></div>
    <div class="card cf-cups" id="cfCups"><p class="muted small">Φόρτωση καφέδων…</p></div>
    ${L.topics.length ? L.topics.map(t => `
      <button class="card cf-t ${t.pinned ? 'pin' : ''}" data-id="${t.id}">
        <b>${t.pinned ? '📌 ' : ''}${h(t.title)}</b>
        ${t.excerpt ? `<span class="small muted cf-ex">${h(t.excerpt)}${t.excerpt.length >= 140 ? '…' : ''}</span>` : ''}
        <span class="small muted">${h(t.author)} · ${t.replies} απαντήσεις · ${ago(t.last)}</span>
      </button>`).join('') : '<div class="card"><p class="muted">Δεν υπάρχουν ακόμη θέματα. Ανοίξτε το πρώτο! 🎄</p></div>'}
    <p class="muted small center">Τα θέματα σβήνονται στο τέλος της σχολικής χρονιάς, εκτός από τα καρφιτσωμένα.</p>`;
  cupsStart(ctx);
  $$('.cf-t').forEach(b => b.onclick = () => { UI.cfTopic = Number(b.dataset.id); viewCoffee(ctx); });
  $('#fT').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const title = await checked(S, String(f.get('title'))); if (title === null) return;
    const body = await checked(S, String(f.get('body'))); if (body === null) return;
    try { const r = await portalApi(S, 'cf_new', { method: 'POST', body: { title, body } }); UI.cfTopic = r.id; toast('Δημοσιεύτηκε.'); viewCoffee(ctx); }
    catch (err) { toast(err.message, 'err'); }
  };
}

function notice(ctx) {
  const { S, persist } = ctx;
  $('#main').innerHTML = `<div class="card"><h2>☕ Coffee corner</h2>
    <p>Ένας χώρος για ανταλλαγή απόψεων και ιδεών μεταξύ συναδέλφων.</p>
    <ul><li>Ό,τι γράφετε το βλέπουν <b>όλοι οι συνάδελφοι και η Διεύθυνση</b>.</li>
      <li><b>Όχι ονόματα ή στοιχεία μαθητών.</b> Η εφαρμογή κρύβει αυτόματα ονόματα των μαθητών σας πριν την αποστολή, αλλά η ευθύνη μένει σε όποιον γράφει.</li>
      <li>Σβήνετε όποτε θέλετε τα δικά σας μηνύματα. Η Διεύθυνση μπορεί να σας προτείνει διαγραφή ή, ως τελευταία λύση, να αποκρύψει ένα μήνυμα.</li></ul>
    <p><button class="primary" id="ack">Κατάλαβα</button></p></div>`;
  $('#ack').onclick = async () => { S.settings.cfAck = new Date().toISOString(); await persist(); viewCoffee(ctx); };
}

/** Απόκρυψη ονομάτων πριν την αποστολή· επιστρέφει το κείμενο προς αποστολή ή null (ακύρωση/διόρθωση) */
async function checked(S, text) {
  const r = maskStudents(text, S.students, staffCache);
  if (!r.hits) return text;
  return new Promise(res => {
    const dlg = document.createElement('dialog');
    dlg.className = 'card';
    dlg.innerHTML = `<h2>Κρύφτηκε όνομα μαθητή</h2>
      <p class="small">Το κείμενο περιείχε ${r.hits === 1 ? 'όνομα μαθητή' : r.hits + ' ονόματα μαθητών'}. Θα σταλεί έτσι:</p>
      <p class="cf-prev">${h(r.text)}</p>
      <p class="row"><button class="primary" value="send">Αποστολή</button><button value="edit">Διόρθωση</button></p>`;
    document.body.append(dlg);
    dlg.querySelectorAll('button').forEach(b => b.onclick = () => { dlg.close(); dlg.remove(); res(b.value === 'send' ? r.text : null); });
    dlg.addEventListener('cancel', () => { dlg.remove(); res(null); });
    dlg.showModal();
  });
}

async function topicView(ctx, id) {
  const { S, UI } = ctx;
  const main = $('#main');
  let T;
  try { T = (await portalApi(S, 'cf_topic&id=' + id)).topic; }
  catch (e) { if (e.status === 404) { UI.cfTopic = null; return viewCoffee(ctx); } main.innerHTML = `<div class="card"><p class="warn">${h(e.message)}</p></div>`; return; }
  const post = p => `<div class="card cf-p ${p.first ? 'first' : ''} ${p.hidden ? 'hid' : ''}">
      <div class="small muted"><b>${h(p.author)}</b> · ${ago(p.at)}${p.hidden ? ' · <span class="chip-warn">αποκρύφθηκε</span>' : ''}</div>
      ${p.deleted ? '<p class="muted">Το αρχικό μήνυμα διαγράφηκε από τον συντάκτη.</p>'
        : p.hidden && !T.dir && !p.mine ? '<p class="muted">Το μήνυμα αποκρύφθηκε από τη Διεύθυνση.</p>'
        : `<p class="pre">${h(p.body)}</p>`}
      ${p.rec ? `<p class="small warn">Σύσταση για διαγραφή από ${h(p.rec.by)}${p.rec.note ? ': ' + h(p.rec.note) : ''}${p.mine ? ' — μπορείτε να το διαγράψετε με το κουμπί «Διαγραφή».' : ''}</p>` : ''}
      ${p.deleted ? '' : `<p class="row cf-acts">
        <button class="ghost cfLike" data-id="${p.id}" aria-pressed="${p.liked}">${p.liked ? '👍' : '👍🏻'} ${p.likes || ''}</button>
        ${p.mine ? `<button class="ghost cfDel" data-id="${p.id}">Διαγραφή</button>` : ''}
        ${T.dir && !p.mine ? `<button class="ghost cfRec" data-id="${p.id}">Σύσταση για διαγραφή</button>
          <button class="ghost cfHide" data-id="${p.id}" data-v="${p.hidden ? 0 : 1}">${p.hidden ? 'Επαναφορά' : 'Απόκρυψη'}</button>` : ''}</p>`}
    </div>`;
  main.innerHTML = `
    <p class="row cf-top"><button class="link" id="cfBack">← Όλα τα θέματα</button><span id="cfCupMini" title="Ο καφές σας"></span></p>
    <div class="card"><h2>${T.pinned ? '📌 ' : ''}${h(T.title)}</h2>
      ${T.dir ? `<button class="ghost" id="cfPin">${T.pinned ? 'Ξεκαρφίτσωμα' : '📌 Καρφίτσωμα'}</button>` : ''}</div>
    ${T.posts.map(post).join('')}
    <div class="card"><form id="fR"><label>Απάντηση <textarea name="body" rows="3" maxlength="4000" required></textarea></label>
      <button class="primary">Αποστολή</button></form></div>`;
  cupsStart(ctx);
  const reload = () => topicView(ctx, id);
  const act = (sel, fn) => $$(sel).forEach(b => b.onclick = async () => { b.disabled = true; try { await fn(b); } catch (e) { toast(e.message, 'err'); } reload(); });
  $('#cfBack').onclick = () => { UI.cfTopic = null; viewCoffee(ctx); };
  act('.cfLike', b => portalApi(S, 'cf_like', { method: 'POST', body: { id: Number(b.dataset.id) } }));
  act('.cfDel', async b => { if (!confirm('Διαγραφή του μηνύματός σας;')) return; await portalApi(S, 'cf_del', { method: 'POST', body: { id: Number(b.dataset.id) } }); toast('Διαγράφηκε.'); });
  act('.cfRec', async b => { const note = prompt('Σύσταση για διαγραφή. Λόγος (προαιρετικά):', ''); if (note === null) return; await portalApi(S, 'cf_rec', { method: 'POST', body: { id: Number(b.dataset.id), note } }); toast('Στάλθηκε η σύσταση στον συντάκτη.'); });
  act('.cfHide', async b => { const hide = b.dataset.v === '1'; if (!confirm(hide ? 'Απόκρυψη του μηνύματος από όλους (τελευταία λύση);' : 'Επαναφορά του μηνύματος;')) return; await portalApi(S, 'cf_hide', { method: 'POST', body: { id: Number(b.dataset.id), hide } }); });
  if ($('#cfPin')) $('#cfPin').onclick = async () => { try { await portalApi(S, 'cf_pin', { method: 'POST', body: { id, pin: !T.pinned } }); } catch (e) { toast(e.message, 'err'); } reload(); };
  $('#fR').onsubmit = async e => {
    e.preventDefault();
    const body = await checked(S, String(new FormData(e.target).get('body'))); if (body === null) return;
    try { await portalApi(S, 'cf_reply', { method: 'POST', body: { id, body } }); reload(); }
    catch (err) { toast(err.message, 'err'); }
  };
}

/* ================= εικονικός καφές ================= */
// Παραγγέλνετε έναν καφέ· το φλιτζάνι αδειάζει μόνο όσο είστε μέσα στο Coffee corner (30 λεπτά παραμονής).
// Οι συνάδελφοι βλέπουν ποιος πίνει καφέ τώρα. Σήμα παρουσίας κάθε 30″, μόνο όσο η οθόνη είναι ανοιχτή.
const CUP_ICON = { greek: '☕', frappe: '🥤', freddo: '🧋', espresso: '☕', cappuccino: '☕', tea: '🍵', choco: '🍫' };
const CUP_COLOR = { greek: '#5b3a1e', frappe: '#b08356', freddo: '#7a4e2a', espresso: '#3b2412', cappuccino: '#c9a27a', tea: '#9c6b1c', choco: '#4a2615' };
let cupTimer = null, cupCtx = null, cupData = null, cupTick = null, cupAt = 0;

/** Φλιτζάνι SVG γεμάτο κατά left (0–1) */
function cupSvg(kind, left, size = 44) {
  const tall = kind === 'frappe' || kind === 'freddo';
  const H = 40, top = 8, fillH = Math.round(H * Math.max(0, Math.min(1, left)));
  const col = CUP_COLOR[kind] || '#6b4423';
  const id = 'c' + Math.random().toString(36).slice(2, 8);
  const body = tall ? 'M14 8 L46 8 L42 48 L18 48 Z' : 'M8 8 L48 8 L44 40 Q42 48 34 48 L22 48 Q14 48 12 40 Z';
  return `<svg class="cup" width="${size}" height="${size}" viewBox="0 0 60 60" aria-hidden="true">
    <defs><clipPath id="${id}"><path d="${body}"/></clipPath></defs>
    ${left > 0.02 && !tall ? `<path class="steam" d="M22 5 q-3 -3 0 -5 M30 5 q-3 -3 0 -5 M38 5 q-3 -3 0 -5" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".45"/>` : ''}
    <rect x="0" y="${top + H - fillH}" width="60" height="${fillH}" fill="${col}" clip-path="url(#${id})"/>
    ${tall ? '<line x1="36" y1="0" x2="32" y2="30" stroke="currentColor" stroke-width="2"/>' : '<path d="M46 16 q10 0 9 9 q-1 9 -11 9" fill="none" stroke="currentColor" stroke-width="2.5"/>'}
    <path d="${body}" fill="none" stroke="currentColor" stroke-width="2.5"/>
    ${tall ? '' : '<path d="M4 52 L52 52" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>'}
  </svg>`;
}

function cupsStart(ctx) {
  cupCtx = ctx;
  if (!cupTimer) {
    cupTimer = setInterval(cupsPing, 30000);
    document.addEventListener('visibilitychange', cupsVis);
    window.addEventListener('pagehide', cupsStop);
  }
  cupsPing();
}

function cupsVis() { if (document.visibilityState === 'visible') cupsPing(); else cupsLeave(); }

/** Έξοδος από το Coffee corner: ο καφές μένει στο τραπέζι */
function cupsLeave() {
  if (!cupCtx) return;
  portalApi(cupCtx.S, 'cf_cup_leave', { method: 'POST', body: {} }).catch(() => {});
}

export function cupsStop() {
  if (cupTimer) { clearInterval(cupTimer); cupTimer = null; cupsLeave(); }
  clearInterval(cupTick); cupTick = null;
  document.removeEventListener('visibilitychange', cupsVis);
  window.removeEventListener('pagehide', cupsStop);
}

async function cupsPing() {
  if (!document.getElementById('cfCups') && !document.getElementById('cfCupMini')) return cupsStop();   // βγήκε από το Coffee corner
  if (document.visibilityState !== 'visible') return;
  try { cupData = await portalApi(cupCtx.S, 'cf_cups'); cupAt = Date.now(); cupsDraw(); } catch { /* χωρίς δίκτυο: ξαναδοκιμάζει στο επόμενο σήμα */ }
}

/** Τοπικά, ανάμεσα στα σήματα, το φλιτζάνι συνεχίζει να αδειάζει ομαλά */
const liveLeft = c => Math.max(0, c.left - (Date.now() - cupAt) / 1000 / ((cupData?.minutes || 30) * 60));

function cupsDraw() {
  const D = cupData; if (!D) return;
  const mini = document.getElementById('cfCupMini');
  if (mini) mini.innerHTML = D.mine ? `${cupSvg(D.mine.kind, liveLeft(D.mine), 28)}` : '';
  const box = document.getElementById('cfCups'); if (!box) return;
  const others = D.now.filter(c => !c.me);
  const mins = c => Math.ceil(liveLeft(c) * D.minutes);
  box.innerHTML = `
    <div class="cf-mycup">
      ${D.mine ? `${cupSvg(D.mine.kind, liveLeft(D.mine), 64)}
        <div><b>${h(D.mine.name)}</b><br><span class="small muted">Απομένουν ~${mins(D.mine)}′ παραμονής · αδειάζει μόνο όσο είστε εδώ</span><br>
          <button class="ghost small" id="cupDone">Τελείωσα</button></div>`
      : `<div class="cup-empty">${cupSvg('greek', 0, 64)}</div>
        <div><b>Ένας καφές;</b>${D.total ? `<span class="small muted"> · ${D.total} ${D.total === 1 ? 'φλιτζάνι' : 'φλιτζάνια'} ως τώρα</span>` : ''}
          <div class="cf-menu">${Object.entries(D.kinds).map(([k, n]) => `<button class="ghost small cupOrder" data-k="${k}">${CUP_ICON[k] || '☕'} ${h(n)}</button>`).join('')}</div></div>`}
    </div>
    <div class="cf-now"><span class="small muted">${others.length ? 'Πίνουν καφέ τώρα:' : 'Κανείς άλλος δεν πίνει καφέ αυτή τη στιγμή.'}</span>
      ${others.map(c => `<span class="cf-who" title="${h(c.name)} · ${mins(c)}′">${cupSvg(c.kind, liveLeft(c), 30)}<span class="small">${h(c.author)}</span></span>`).join('')}
    </div>`;
  box.querySelectorAll('.cupOrder').forEach(b => b.onclick = async () => {
    try { cupData = await portalApi(cupCtx.S, 'cf_cup', { method: 'POST', body: { kind: b.dataset.k } }); cupAt = Date.now(); toast('Ο καφές σας σερβιρίστηκε! ☕'); cupsDraw(); }
    catch (e) { toast(e.message, 'err'); }
  });
  const done = box.querySelector('#cupDone');
  if (done) done.onclick = async () => {
    try { cupData = await portalApi(cupCtx.S, 'cf_cup_done', { method: 'POST', body: {} }); cupAt = Date.now(); cupsDraw(); } catch (e) { toast(e.message, 'err'); }
  };
  if (!cupTick) cupTick = setInterval(() => { if (document.getElementById('cfCups') || document.getElementById('cfCupMini')) cupsDraw(); else { clearInterval(cupTick); cupTick = null; } }, 20000);
}
