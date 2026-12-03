// Φύλλα απαντήσεων μέσα στο διαγώνισμα: κλειδί, εκτύπωση, σάρωση, αποτελέσματα.
import { $, $$, h, fullName, fmtDate, toast } from './util.js';
import { MAXQ, LET, GR, TYPES, labels, optLabel, FROM_GR, grade, cleanAns, itemAnalysis, sheetsHtml, grayOf, locateAll, readAnswers, geo } from './quiz.js';

const fmt = v => v == null ? '' : (Math.round(v * 10) / 10).toString().replace('.', ',');
let tab = 'key';
let camera = null;   // { stream, timer }

/**
 * ctx: { S, t (διαγώνισμα), c (μάθημα), list (μαθητές), secName, persist, rerender }
 * Γράφει μέσα στο #qz και δένει τα γεγονότα.
 */
export function quizSection(ctx) {
  const el = $('#qz'); if (!el) return;
  const { t } = ctx;
  stopCamera();
  if (!t.quiz) {
    el.innerHTML = `<div class="card"><h2>Φύλλο απαντήσεων</h2>
      <p class="small">Ερωτήσεις <b>Σωστό/Λάθος</b>, <b>πολλαπλής επιλογής</b> και <b>αντιστοίχισης</b>: τυπώνετε ένα φύλλο με το όνομα κάθε μαθητή,
      το σαρώνετε με την κάμερα του κινητού και βαθμολογείται αυτόματα. Οι φωτογραφίες δεν φεύγουν από τη συσκευή.</p>
      <button class="primary" id="qzNew">Δημιουργία φύλλου απαντήσεων</button></div>`;
    $('#qzNew').onclick = async () => {
      t.quiz = { items: [], ngroups: 1, neg: 0, scale: 20 };
      tab = 'key'; await ctx.persist(); quizSection(ctx);
    };
    return;
  }
  const tabs = { key: 'Ερωτήσεις & κλειδί', print: 'Εκτύπωση', scan: 'Σάρωση', res: 'Αποτελέσματα' };
  if (!t.quiz.items.length) tab = 'key';
  el.innerHTML = `<div class="card"><h2>Φύλλο απαντήσεων</h2>
    <div class="seg qztabs">${Object.entries(tabs).map(([k, l]) => `<button data-qt="${k}" class="${k === tab ? 'on' : ''}" ${k !== 'key' && !t.quiz.items.length ? 'disabled' : ''}>${l}</button>`).join('')}</div>
    <div id="qzBody"></div></div>`;
  $$('[data-qt]').forEach(b => b.onclick = () => { tab = b.dataset.qt; quizSection(ctx); });
  ({ key: keyTab, print: printTab, scan: scanTab, res: resTab })[tab](ctx);
}

/* ---------- βοηθητικά φύλλων ---------- */
function sheetsOf(ctx) {
  const { S, t, list } = ctx;
  S.qzSheets ||= {}; S.qzSeq ||= 1000;
  const mine = Object.entries(S.qzSheets).filter(([, s]) => s.t === t.id);
  const byAm = new Map(mine.map(([id, s]) => [s.am, { id: +id, ...s }]));
  return list.map((st, i) => {
    let s = byAm.get(st.am);
    if (!s) {
      const id = ++S.qzSeq;
      S.qzSheets[id] = { t: t.id, am: st.am, grp: t.quiz.ngroups > 1 ? (i % 2 ? 'B' : 'A') : 'A', ans: null, uns: null };
      s = { id, ...S.qzSheets[id] };
    }
    return { ...s, st };
  });
}
// ο βαθμός του φύλλου μπαίνει στους βαθμούς του διαγωνίσματος (κλίμακα 20)
function syncMarks(ctx) {
  const { S, t } = ctx;
  for (const [, s] of Object.entries(S.qzSheets || {})) {
    if (s.t !== t.id) continue;
    if (s.ans == null) { if (s.fromQz) delete t.marks[s.am]; continue; }
    const g = grade(t.quiz, s.grp, s.ans);
    t.marks[s.am] = Math.round(g.score / t.quiz.scale * 20 * 10) / 10;
    s.fromQz = true;
  }  ctx.onMarks?.();
}

/* ---------- Κλειδί ---------- */
function keyTab(ctx) {
  const { t } = ctx, q = t.quiz, items = q.items;
  const blank = () => ({ t: 'mc', n: items.length && items[items.length - 1].t === 'mc' ? items[items.length - 1].n : 4, p: items.length ? items[items.length - 1].p : 1, a: '', b: '' });
  const body = $('#qzBody');
  const keyBtns = (it, i, w) => LET.slice(0, it.n).map(L => `<button type="button" data-i="${i}" data-w="${w}" data-l="${L}" class="kb ${it[w] === L ? (w === 'a' ? 'on' : 'onb') : ''}">${h(optLabel(it, L))}</button>`).join('');
  const draw = () => {
    const two = q.ngroups > 1, lbs = labels(items);
    const tot = items.reduce((s, it) => s + (+it.p || 0), 0);
    const miss = items.filter(it => !it.a || (two && !it.b)).length;
    body.innerHTML = `
      <details ${items.length > 1 || items.some(x => x.a) ? '' : 'open'} class="qc"><summary>Γρήγορη σύνθεση</summary>
        <div class="row small">
          <label>Σ/Λ <input type="number" min="0" id="qcTf" value="0" class="n3"></label>
          <label>Πολλαπλής <input type="number" min="0" id="qcMc" value="0" class="n3"></label>
          <label>με επιλογές <select id="qcMcN">${[2, 3, 4, 5].map(n => `<option ${n === 4 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label>Αντιστοιχίσεις <input type="number" min="0" id="qcMt" value="0" class="n3"></label>
          <label>× στοιχεία <input type="number" min="1" id="qcMtN" value="5" class="n3"></label>
          <button type="button" id="qcGo">Δημιουργία</button> <span id="qcSum" class="muted"></span>
        </div>
      </details>
      <div class="row small">
        <label>Ερωτήσεις <input type="number" min="1" max="${MAXQ}" id="qzN" value="${items.length || 1}" class="n3"></label>
        <label>Ομάδες <select id="qzNg"><option value="1" ${q.ngroups > 1 ? '' : 'selected'}>1</option><option value="2" ${q.ngroups > 1 ? 'selected' : ''}>2 (Α/Β εναλλάξ)</option></select></label>
        <label>Κλίμακα <select id="qzScale">${[20, 10, 100].map(s => `<option ${q.scale === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label>Λάθος αφαιρεί <select id="qzNeg">${[[0, 'τίποτα'], [0.25, '¼ ερώτησης'], [1 / 3, '⅓ ερώτησης'], [0.5, '½ ερώτησης'], [1, 'όλη την ερώτηση']].map(([v, l]) => `<option value="${v}" ${Math.abs((+q.neg || 0) - v) < 1e-6 ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>Όλες <select id="qzAllT"><option value="">— τύπος —</option>${Object.entries(TYPES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label>Μονάδες όλων <select id="qzAllP"><option value="">—</option><option value="eq">ίσες ως το ${q.scale}</option>${[0.5, 1, 2, 5].map(v => `<option value="${v}">${String(v).replace('.', ',')}</option>`).join('')}</select></label>
      </div>
      <div class="scrollx"><table class="grid qz-tbl"><thead><tr><th>#</th><th>Τύπος</th><th>Επιλογές</th><th>Μονάδες</th><th>Σωστή${two ? ' Α' : ''}</th>${two ? '<th>Σωστή Β</th>' : ''}</tr></thead><tbody>
        ${items.map((it, i) => `<tr><td><b>${lbs[i]}</b></td>
          <td><select data-i="${i}" data-f="t">${Object.entries(TYPES).map(([k, l]) => `<option value="${k}" ${it.t === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
          <td>${it.t === 'tf' ? '<span class="muted">Σ / Λ</span>' : `<select data-i="${i}" data-f="n">${[2, 3, 4, 5].map(n => `<option ${it.n === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`}</td>
          <td><input type="number" min="0" step="0.25" class="n3" data-i="${i}" data-f="p" value="${it.p}"></td>
          <td class="qz-key">${keyBtns(it, i, 'a')}</td>${two ? `<td class="qz-key">${keyBtns(it, i, 'b')}</td>` : ''}</tr>`).join('')}
      </tbody></table></div>
      <p class="small">Σύνολο μονάδων: <b>${Math.round(tot * 100) / 100}</b>${miss ? ` · <span class="warnc">${miss} χωρίς κλειδί (δεν μετρούν)</span>` : ''}
        ${Object.values(ctx.S.qzSheets || {}).some(s => s.t === t.id && s.ans) ? ' · <span class="muted">οι σαρωμένοι βαθμοί ξαναϋπολογίζονται αυτόματα</span>' : ''}</p>
      <p class="row"><button class="danger" id="qzDel">Διαγραφή φύλλου απαντήσεων</button></p>`;
    bind();
  };
  const save = async () => { syncMarks(ctx); await ctx.persist(); };
  const bind = () => {
    body.onclick = async e => {
      const b = e.target.closest('button[data-l]'); if (!b) return;
      const it = items[+b.dataset.i], w = b.dataset.w;
      it[w] = it[w] === b.dataset.l ? '' : b.dataset.l;
      await save(); draw();
    };
    body.onchange = async e => {
      const x = e.target, it = items[+x.dataset.i];
      if (it && x.dataset.f) {
        if (x.dataset.f === 't') { it.t = x.value; it.n = it.t === 'tf' ? 2 : (it.t === 'mt' ? 5 : 4); if (it.t !== 'mt') delete it.g; }
        if (x.dataset.f === 'n') it.n = +x.value;
        if (x.dataset.f === 'p') it.p = Math.max(0, +x.value || 0);
        if (LET.indexOf(it.a) >= it.n) it.a = '';
        if (LET.indexOf(it.b) >= it.n) it.b = '';
        await save(); draw(); return;
      }
    };
    const qv = id => Math.max(0, +$(id).value || 0);
    const qsum = () => { const n = qv('#qcTf') + qv('#qcMc') + qv('#qcMt') * Math.max(1, qv('#qcMtN')); $('#qcSum').textContent = n ? n + ' γραμμές' + (n > MAXQ ? ` · πάνω από ${MAXQ}!` : '') + (n > 20 && n <= MAXQ ? ' · φύλλο ολόκληρο Α4' : '') : ''; return n; };
    ['#qcTf', '#qcMc', '#qcMt', '#qcMtN'].forEach(id => $(id).oninput = qsum);
    $('#qcGo').onclick = async () => {
      const n = qsum(); if (!n) return;
      if (n > MAXQ) return toast(`Το μέγιστο είναι ${MAXQ} γραμμές.`, 'err');
      if (items.some(it => it.a || it.b) && !confirm('Οι ερωτήσεις και τα κλειδιά θα αντικατασταθούν. Συνέχεια;')) return;
      const p = items.length ? items[0].p : 1, mcN = +$('#qcMcN').value, out = [];
      for (let i = 0; i < qv('#qcTf'); i++) out.push({ t: 'tf', n: 2, p, a: '', b: '' });
      for (let i = 0; i < qv('#qcMc'); i++) out.push({ t: 'mc', n: mcN, p, a: '', b: '' });
      for (let g = 1; g <= qv('#qcMt'); g++) for (let i = 0; i < Math.max(1, qv('#qcMtN')); i++) out.push({ t: 'mt', n: 5, p, a: '', b: '', g });
      items.length = 0; out.forEach(x => items.push(x));
      await save(); quizSection(ctx);
    };
    $('#qzN').onchange = async e => {
      const n = Math.max(1, Math.min(MAXQ, +e.target.value || 1));
      while (items.length < n) items.push(blank());
      items.length = n; await save(); quizSection(ctx);
    };
    $('#qzNg').onchange = async e => { q.ngroups = +e.target.value; await save(); draw(); };
    $('#qzScale').onchange = async e => { q.scale = +e.target.value; await save(); draw(); };
    $('#qzNeg').onchange = async e => { q.neg = +e.target.value; await save(); draw(); };
    $('#qzAllT').onchange = async e => {
      if (!e.target.value) return;
      items.forEach(it => { it.t = e.target.value; it.n = it.t === 'tf' ? 2 : (it.t === 'mt' ? 5 : 4); if (it.t !== 'mt') delete it.g; if (LET.indexOf(it.a) >= it.n) it.a = ''; if (LET.indexOf(it.b) >= it.n) it.b = ''; });
      await save(); draw();
    };
    $('#qzAllP').onchange = async e => {
      if (e.target.value === '') return;
      const v = e.target.value === 'eq' ? Math.round(q.scale / Math.max(1, items.length) * 100) / 100 : +e.target.value;
      items.forEach(it => { it.p = v; }); await save(); draw();
    };
    $('#qzDel').onclick = async () => {
      if (!confirm('Διαγραφή του φύλλου απαντήσεων και των σαρώσεων; (Οι βαθμοί του διαγωνίσματος μένουν.)')) return;
      for (const [id, s] of Object.entries(ctx.S.qzSheets || {})) if (s.t === t.id) delete ctx.S.qzSheets[id];
      delete t.quiz; await ctx.persist(); quizSection(ctx);
    };
  };
  if (!items.length) items.push(blank());
  draw();
}

/* ---------- Εκτύπωση ---------- */
function printTab(ctx) {
  const { t, list } = ctx, nq = t.quiz.items.length, big = nq > 20;
  const body = $('#qzBody');
  body.innerHTML = `
    <p class="small">${list.length} φύλλα, ένα για κάθε μαθητή, με το όνομά του${t.quiz.ngroups > 1 ? ' και την ομάδα (Α/Β εναλλάξ)' : ''}.
      ${big ? 'Με πάνω από 20 ερωτήσεις το φύλλο είναι ολόκληρο Α4 όρθιο.' : ''}
      Εκτύπωση σε <b>κλίμακα 100%</b> (όχι «προσαρμογή στη σελίδα»).</p>
    <p class="row">
      <button class="primary" id="pA4">🖨 ${big ? 'Α4' : 'Α4 (2 φύλλα ανά σελίδα, κόβεται στη μέση)'}</button>
      ${big ? '' : '<button id="pA5">🖨 Α5 (ένα ανά σελίδα)</button>'}
    </p>
    <p class="muted small">Ανάγνωση: «Σάρωση» με την κάμερα ή φωτογραφίες των φύλλων. Ένα φύλλο που τυπώθηκε ξανά κρατά τον ίδιο κωδικό.</p>`;
  const go = async a5 => {
    const sheets = sheetsOf(ctx); await ctx.persist();
    const info = { school: ctx.S.settings.school || '', year: schoolYear(t.date), title: t.title || 'Διαγώνισμα', unit: ctx.c.title, section: ctx.secName, date: fmtDate(t.date) };
    const p = $('#print');
    p.className = 'qzprint';
    p.innerHTML = sheetsHtml(t.quiz, sheets, info, a5);
    document.body.classList.toggle('a5print', !!a5 && !big);
    window.print();
    setTimeout(() => { p.className = ''; document.body.classList.remove('a5print'); }, 1000);
  };
  $('#pA4').onclick = () => go(false);
  const a5 = $('#pA5'); if (a5) a5.onclick = () => go(true);
}
const schoolYear = d => { const [y, m] = d.split('-').map(Number); const s = m >= 9 ? y : y - 1; return `${s}-${s + 1}`; };

/* ---------- Σάρωση ---------- */
function scanTab(ctx) {
  const { S, t } = ctx;
  sheetsOf(ctx);
  const body = $('#qzBody');
  body.innerHTML = `
    <p class="row"><button class="primary" id="camOn">📷 Άνοιγμα κάμερας</button><button id="camOff" hidden>Κλείσιμο κάμερας</button>
      <label class="btnlike">🖼 Φωτογραφίες… <input type="file" id="qzFiles" accept="image/*" multiple hidden></label></p>
    <div id="cam" class="cam" hidden><video id="vid" playsinline muted></video><div id="hint" class="hint">Στρέψτε την κάμερα σε ένα φύλλο, ώστε να φαίνονται και τα 4 μαύρα τετράγωνα.</div></div>
    <p id="qzStatus" class="muted small"></p>
    <div id="scans"></div>`;
  const status = (m, cls = '') => { const e = $('#qzStatus'); e.textContent = m; e.className = 'small ' + (cls || 'muted'); };
  const done = new Map(); let last = null; const allow = new Set();
  const addRow = (s, g, again) => {
    const it = t.quiz.items;
    const row = document.createElement('div'); row.className = 'qz-scan';
    row.innerHTML = `<span class="sc">${fmt(g.score)}<span class="muted small">/${t.quiz.scale}</span></span>
      <span><b>${h(fullName(s.st))}</b>${t.quiz.ngroups > 1 ? ' · Ομάδα ' + GR[s.grp] : ''}${again ? ' · <span class="muted">ξανασαρώθηκε</span>' : ''}<br>
      ${s.ans.split('').map((L, i) => `<span class="cell ${g.per[i] === 1 ? 'ok' : g.per[i] === -1 ? 'bad' : ''} ${s.uns && s.uns[i] === '1' ? 'uns' : ''}">${h(optLabel(it[i], L))}</span>`).join('')}</span>`;
    $('#scans').prepend(row);
  };
  async function processOne(loc, needStable) {
    const raw = S.qzSheets[loc.id];
    if (!raw || raw.t !== t.id) { last = null; return { msg: raw ? 'Το φύλλο ' + loc.id + ' είναι άλλου διαγωνίσματος.' : 'Το φύλλο ' + loc.id + ' δεν είναι από αυτή τη συσκευή.' }; }
    if (loc.G.H !== geo(t.quiz.items.length).H) return { msg: 'Ο αριθμός ερωτήσεων άλλαξε μετά την εκτύπωση του φύλλου· τυπώστε ξανά.' };
    const st = ctx.list.find(x => x.am === raw.am) || { surname: '?', first: raw.am, am: raw.am };
    const { ans, uns } = readAnswers(loc.img, loc.H, loc.G, t.quiz.items);
    if (done.has(loc.id) && done.get(loc.id) === ans) return { msg: 'Ήδη σαρώθηκε: ' + fullName(st), same: true };
    if (needStable && raw.ans != null && !done.has(loc.id) && !allow.has(loc.id)) {
      if (raw.ans === ans) return { msg: 'Ήδη καταχωρισμένο: ' + fullName(st) };
      return { msg: 'Ήδη καταχωρισμένο: ' + fullName(st) + '. Πατήστε εδώ για αντικατάσταση με τη νέα ανάγνωση.', ask: loc.id };
    }
    if (needStable) {
      const key = loc.id + '|' + ans;
      if (!last || last.key !== key) { last = { key, n: 1 }; return { msg: 'Κρατήστε σταθερά…' }; }
      if (++last.n < 2) return { msg: 'Κρατήστε σταθερά…' };
    }
    const again = done.has(loc.id) || raw.ans != null;
    raw.ans = ans; raw.uns = uns; raw.at = new Date().toISOString();
    syncMarks(ctx); await ctx.persist();
    done.set(loc.id, ans);
    const g = grade(t.quiz, raw.grp, ans);
    addRow({ ...raw, st }, g, again);
    beep(true);
    return { msg: '✓ ' + fullName(st) + ': ' + fmt(g.score) + '/' + t.quiz.scale, ok: true };
  }
  async function processCanvas(cv, needStable) {
    const found = locateAll(grayOf(cv));
    if (!found.length) { last = null; return [{ msg: found.error || 'Δεν βρέθηκε φύλλο.' }]; }
    const out = [];
    for (const f of (needStable ? found.slice(0, 1) : found)) out.push(await processOne(f, needStable));
    return out;
  }
  // κάμερα
  const video = $('#vid'), cam = $('#cam'), hint = $('#hint'), frame = document.createElement('canvas');
  let busy = false;
  async function tick() {
    if (!camera || busy || video.readyState < 2 || !video.videoWidth) return;
    busy = true;
    try {
      const k = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
      frame.width = Math.round(video.videoWidth * k); frame.height = Math.round(video.videoHeight * k);
      frame.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0, frame.width, frame.height);
      const r = (await processCanvas(frame, true))[0];
      hint.textContent = r.msg; hint.dataset.ask = r.ask || '';
      if (r.ok) { cam.classList.add('hit'); setTimeout(() => cam.classList.remove('hit'), 700); }
    } catch (e) { hint.textContent = e.message; beep(false); }
    finally { busy = false; }
  }
  $('#camOn').onclick = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Ο browser δεν δίνει πρόσβαση στην κάμερα. Χρησιμοποιήστε «Φωτογραφίες».');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      video.srcObject = stream; await video.play();
      camera = { stream, timer: setInterval(tick, 220) };
      cam.hidden = false; $('#camOn').hidden = true; $('#camOff').hidden = false;
      try { const tr = stream.getVideoTracks()[0], c = tr.getCapabilities ? tr.getCapabilities() : {}; if (c.focusMode?.includes('continuous')) await tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* προαιρετικό */ }
      beep(true);
    } catch (e) { status(e.message || 'Δεν άνοιξε η κάμερα.', 'warnc'); }
  };
  $('#camOff').onclick = () => { stopCamera(); cam.hidden = true; $('#camOn').hidden = false; $('#camOff').hidden = true; };
  hint.onclick = () => { if (hint.dataset.ask) { allow.add(+hint.dataset.ask); hint.textContent = 'Νέα ανάγνωση…'; } };
  // φωτογραφίες
  $('#qzFiles').onchange = async e => {
    const files = [...e.target.files]; e.target.value = '';
    let ok = 0, bad = 0;
    for (const f of files) {
      status('Ανάγνωση: ' + f.name + ' … (καταχωρίστηκαν ' + ok + ')');
      await new Promise(r => setTimeout(r, 0));
      try {
        let bmp;
        try { bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }); } catch { bmp = await createImageBitmap(f); }
        const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
        const cv = document.createElement('canvas');
        cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
        cv.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, cv.width, cv.height);
        for (const r of await processCanvas(cv, false)) {
          if (r.ok) ok++;
          else if (!r.same) { bad++; const x = document.createElement('div'); x.className = 'qz-scan err'; x.textContent = f.name + ': ' + r.msg; $('#scans').prepend(x); }
        }
      } catch (x) { bad++; }
    }
    status(`Καταχωρίστηκαν ${ok} φύλλα από ${files.length} εικόνες.` + (bad ? ` ${bad} προβλήματα: δείτε τα κόκκινα.` : ''), bad ? 'warnc' : '');
  };
}
export function stopCamera() {
  if (!camera) return;
  clearInterval(camera.timer);
  camera.stream.getTracks().forEach(tr => tr.stop());
  camera = null;
}
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });
let actx = null;
function beep(ok) {
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = ok ? 1320 : 330; g.gain.value = 0.15;
    o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + (ok ? 0.12 : 0.3));
  } catch { /* χωρίς ήχο */ }
  if (navigator.vibrate) navigator.vibrate(ok ? 60 : [80, 60, 80]);
}

/* ---------- Αποτελέσματα ---------- */
function resTab(ctx) {
  const { t } = ctx, q = t.quiz, it = q.items, lbs = labels(it);
  const sheets = sheetsOf(ctx);
  const body = $('#qzBody');
  const doneS = sheets.filter(s => s.ans != null);
  const scores = doneS.map(s => grade(q, s.grp, s.ans).score);
  const avgS = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  const ia = itemAnalysis(q, sheets);
  body.innerHTML = `
    <p class="small">Σαρώθηκαν <b>${doneS.length}</b> από ${sheets.length}${avgS != null ? ` · ΜΟ <b>${fmt(avgS)}</b>/${q.scale}` : ''}.
      Πατήστε μια απάντηση για διόρθωση· με πορτοκαλί περίγραμμα όσες διαβάστηκαν με αβεβαιότητα.</p>
    <div class="scrollx"><table class="grid qz-res"><thead><tr><th>Μαθητής</th>${q.ngroups > 1 ? '<th>Ομ.</th>' : ''}<th class="num">Βαθμός</th>${lbs.map(l => `<th class="c">${h(l)}</th>`).join('')}<th></th></tr></thead><tbody>
      ${sheets.map(s => {
        const g = s.ans != null ? grade(q, s.grp, s.ans) : null;
        return `<tr data-id="${s.id}"><td>${h(fullName(s.st))}</td>${q.ngroups > 1 ? `<td><button class="link" data-grp="${s.id}" title="Αλλαγή ομάδας">${GR[s.grp]}</button></td>` : ''}
          <td class="num"><b>${g ? fmt(g.score) : ''}</b></td>
          ${it.map((x, i) => { const L = s.ans ? s.ans[i] : ''; const p = g ? g.per[i] : null;
            return `<td class="c qa ${p === 1 ? 'ok' : p === -1 ? 'bad' : ''} ${s.uns && s.uns[i] === '1' ? 'uns' : ''}" data-q="${i}">${s.ans ? h(optLabel(x, L)) : ''}</td>`; }).join('')}
          <td><button class="link" data-man="${s.id}">${s.ans ? '✎' : 'χειροκίνητα'}</button></td></tr>`;
      }).join('')}
    </tbody></table></div>
    ${doneS.length ? `<h2>Ανάλυση ερωτήσεων</h2>
    <div class="scrollx"><table class="grid"><thead><tr><th>#</th><th>Σωστά</th><th>Κενά</th><th>Διακρ.</th><th>Επιλογές (Α${q.ngroups > 1 ? ' / Β' : ''})</th><th></th></tr></thead><tbody>
      ${ia.map(r => `<tr><td><b>${lbs[r.i]}</b></td><td class="num">${r.p == null ? '—' : Math.round(r.p * 100) + '%'}</td><td class="num">${r.blank}</td>
        <td class="num">${r.d == null ? '—' : fmt(r.d)}</td>
        <td class="small">${['A', 'B'].filter(g => g === 'A' || q.ngroups > 1).map(g => Object.entries(r.dist[g]).sort().map(([L, n]) => {
          const key = g === 'B' ? r.it.b : r.it.a; return `<span class="${L === key ? 'okc' : ''}">${h(optLabel(r.it, L))}:${n}</span>`; }).join(' ')).join(' / ')}</td>
        <td class="small warnc">${h(r.flag)}</td></tr>`).join('')}
    </tbody></table></div>` : ''}`;
  const S = ctx.S;
  const save = async (id, ans) => { S.qzSheets[id].ans = ans; if (ans == null) S.qzSheets[id].uns = null; syncMarks(ctx); await ctx.persist(); quizSection(ctx); };
  body.onclick = async e => {
    const td = e.target.closest('td.qa');
    if (td) {
      const id = +td.closest('tr').dataset.id, i = +td.dataset.q, x = it[i];
      const cur = cleanAns(S.qzSheets[id].ans || '', it.length).split('');
      const opts = LET.slice(0, x.n).map(L => optLabel(x, L)).join(', ');
      const v = prompt(`Ερώτηση ${lbs[i]}: απάντηση (${opts}, · για κενή, * για διπλή)`, S.qzSheets[id].ans ? optLabel(x, cur[i]) : '');
      if (v === null) return;
      const L = FROM_GR[v.trim().toUpperCase()] ?? (v.trim() === '' ? '-' : null);
      if (L == null || (LET.includes(L) && LET.indexOf(L) >= x.n)) return toast('Μη έγκυρη απάντηση.', 'err');
      cur[i] = L; return save(id, cur.join(''));
    }
    const mb = e.target.closest('[data-man]');
    if (mb) {
      const id = +mb.dataset.man, s = S.qzSheets[id];
      const now = s.ans ? cleanAns(s.ans, it.length).split('').map((L, i) => optLabel(it[i], L)).join('') : '';
      const v = prompt('Απαντήσεις με τη σειρά, ένα γράμμα ανά ερώτηση (Α–Ε, Σ/Λ, · για κενή).\nΑφήστε το κενό για «δεν έγραψε».', now);
      if (v === null) return;
      if (v.trim() === '') { if (confirm('Να σβηστεί η βαθμολογία του φύλλου;')) save(id, null); return; }
      return save(id, cleanAns(Array.from(v.toUpperCase().replace(/\s+/g, '')).map(c => FROM_GR[c] || '-').join(''), it.length));
    }
    const gb = e.target.closest('[data-grp]');
    if (gb) { const s = S.qzSheets[+gb.dataset.grp]; s.grp = s.grp === 'B' ? 'A' : 'B'; syncMarks(ctx); await ctx.persist(); quizSection(ctx); }
  };
}
