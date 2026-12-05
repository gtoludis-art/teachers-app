// Άδειες στην εφαρμογή: αίτηση εκπαιδευτικού (με ιστορικό στη συσκευή) και αποφάσεις Διεύθυνσης (με QR).
import { $, $$, h, uid, toast, today } from './util.js';
import * as L from './leaves.js';
import qrcode from './vendor/qrcode.mjs';
import { portalApi, connected } from './portal.js';
import * as BOX from './lvbox.js';
import * as SIG from './sig.js';

let sub = 'new';          // new | history | profile | dec | decEdit | decSettings
let editDecId = null;
let scan = null;

const P = S => (S.leave ||= { profile: {}, requests: [], decisions: [], decSettings: {} });
// Λειτουργία Διεύθυνσης: μόνο για Διευθυντή/Υποδιευθυντή της Πύλης (ο ρόλος έρχεται με τη σύνδεση στην Πύλη)
export const isDirection = S => ['director', 'deputy'].includes(String(S.portal?.user?.role || ''));
const toText = (p, S) => p.toMode === 'sek' ? L.DEFAULTS.toSek : p.toMode === 'other' ? (p.toOther || '') : L.DEFAULTS.toOwn;
const relLabel = (kind, fem) => kind === 'A' ? (fem ? 'Αναπληρώτρια' : 'Αναπληρωτής') : (fem ? 'Μόνιμη' : 'Μόνιμος');

let CTX = null;          // για την ολοκλήρωση «κλειστού φακέλου» μετά την εκτύπωση απόφασης
let lastNew = null;      // νέα αίτηση που μόλις αποθηκεύτηκε: προτείνεται αποστολή ή εκτύπωση
// τα στοιχεία της αίτησης (ίδια με το QR)
const reqPayload = r => { const s = r.snap; return { surname: s.surname, first: s.first, father: s.father, gender: s.gender, kind: s.kind, klados: s.klados,
  type: r.type, title: r.title, phrase: r.phrase, from: r.from, to: r.to, days: r.days, submitted: r.submitted, toText: r.toText }; };
async function sendReq(ctx, r, btn) {
  if (!confirm(`Αποστολή της αίτησης στη Διεύθυνση;\n${r.title} · ${L.dmy(r.from)}${r.to !== r.from ? ' – ' + L.dmy(r.to) : ''}\n\nΣτέλνεται κρυπτογραφημένη: την ανοίγει μόνο η Διεύθυνση.`)) return;
  if (btn) btn.disabled = true;
  try {
    const box = await BOX.sealBox(ctx.S, await SIG.sign(ctx.S, ctx.persist, reqPayload(r)));
    const res = await portalApi(ctx.S, 'leave_send', { method: 'POST', body: { box } });
    r.box = res.id; r.sentAt = today(); lastNew = null;
    await ctx.persist();
    toast(res.message || 'Στάλθηκε.');
  } catch (e) { toast(e.message, 'err'); }
  viewLeaves(ctx);
}

export async function viewLeaves(ctx) {
  const { S } = ctx;
  CTX = ctx;
  if (isDirection(S) && connected(S)) BOX.ensureDirKey(S, ctx.persist).catch(() => {});
  await L.loadData();
  const lv = P(S);
  stopScan();
  const tabs = { new: 'Νέα αίτηση', history: 'Οι άδειές μου', profile: 'Τα στοιχεία μου' };
  if (isDirection(S)) Object.assign(tabs, { dec: 'Αποφάσεις (Διεύθυνση)' });
  if ((sub === 'dec' || sub === 'decEdit' || sub === 'decSettings') && !isDirection(S)) sub = 'new';
  $('#main').innerHTML = `<div class="seg wrap">${Object.entries(tabs).map(([k, l]) => `<button data-lt="${k}" class="${k === sub || (k === 'dec' && sub.startsWith('dec')) ? 'on' : ''}">${l}</button>`).join('')}</div><div id="lvBody"></div>`;
  $$('[data-lt]').forEach(b => b.onclick = () => { sub = b.dataset.lt; editDecId = null; viewLeaves(ctx); });
  if (!lv.profile.surname && sub === 'new') sub = 'profile';
  ({ new: newReq, history, profile, dec: decList, decEdit, decSettings })[sub](ctx, lv);
}

/* ================= Στοιχεία ================= */
function profile(ctx, lv) {
  const p = lv.profile;
  const inp = (k, label, extra = '') => `<label>${label} <input name="${k}" value="${h(p[k] ?? '')}" ${extra}></label>`;
  $('#lvBody').innerHTML = `<div class="card">
    <h2>Τα στοιχεία μου (για τις αιτήσεις)</h2>
    <p class="muted small">Μένουν μόνο σε αυτή τη συσκευή, κρυπτογραφημένα. Γράψτε το όνομα <b>με πεζά και τόνους</b> (π.χ. Τολούδης Γεώργιος), για να γράφεται σωστά και στις αποφάσεις.</p>
    <form id="pf">
      <div class="row">${inp('surname', 'Επώνυμο', 'required')}${inp('first', 'Όνομα', 'required')}${inp('father', 'Πατρώνυμο', 'required')}</div>
      <div class="row">
        <label>Στην αίτηση <select name="gender"><option value="M" ${p.gender !== 'F' ? 'selected' : ''}>«Ο Αιτών»</option><option value="F" ${p.gender === 'F' ? 'selected' : ''}>«Η Αιτούσα»</option></select></label>
        <label>Σχέση εργασίας <select name="kind"><option value="M" ${p.kind !== 'A' ? 'selected' : ''}>Μόνιμος/η</option><option value="A" ${p.kind === 'A' ? 'selected' : ''}>Αναπληρωτής/τρια</option></select></label>
        ${inp('am', 'Αρ. Μητρώου (μόνιμοι)', 'inputmode="numeric"')}
        ${inp('klados', 'Κλάδος / ειδικότητα', 'placeholder="π.χ. ΠΕ80 Οικονομίας"')}
      </div>
      ${inp('schools', 'Σχολεία στα οποία υπηρετώ', `placeholder="${L.DEFAULTS.school}"`)}
      <div class="row">${inp('address1', 'Ταχ. διεύθυνση (οδός, αριθμός)')}${inp('address2', 'ΤΚ, πόλη', 'placeholder="69100, Κομοτηνή"')}</div>
      <div class="row">${inp('phone', 'Τηλέφωνο', 'inputmode="tel"')}${inp('mobile', 'Κινητό', 'inputmode="tel"')}${inp('email', 'E-mail', 'type="email"')}</div>
      <label>Οι αιτήσεις μου πηγαίνουν προς
        <select name="toMode">
          <option value="own" ${(p.toMode || 'own') === 'own' ? 'selected' : ''}>${L.DEFAULTS.toOwn}</option>
          <option value="sek" ${p.toMode === 'sek' ? 'selected' : ''}>${L.DEFAULTS.toSek} (περισσότερες ώρες εργαστηρίου)</option>
          <option value="other" ${p.toMode === 'other' ? 'selected' : ''}>άλλο σχολείο…</option>
        </select></label>
      <label id="toOtherW" ${p.toMode === 'other' ? '' : 'hidden'}>Παραλήπτης <input name="toOther" value="${h(p.toOther || '')}" placeholder="π.χ. τη Διεύθυνση του 1ου ΓΕΛ Κομοτηνής"></label>
      <p class="muted small">Η αίτηση πηγαίνει στο σχολείο με τις περισσότερες ώρες σας. Αν δεν είναι το 2ο ΕΠΑΛ, την απόφαση την εκδίδει εκείνο το σχολείο.</p>
      <button class="primary">Αποθήκευση</button>
    </form></div>`;
  $('select[name=toMode]').onchange = e => { $('#toOtherW').hidden = e.target.value !== 'other'; };
  $('#pf').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    for (const [k, v] of f) p[k] = String(v).trim();
    await ctx.persist(); toast('Αποθηκεύτηκε.'); sub = 'new'; viewLeaves(ctx);
  };
}

/* ================= Νέα αίτηση ================= */
function newReq(ctx, lv) {
  const p = lv.profile, kind = p.kind === 'A' ? 'A' : 'M';
  const groups = {};
  for (const t of L.typesFor(kind)) (groups[t.group] ||= []).push(t);
  $('#lvBody').innerHTML = `<div class="card">
    <p class="small muted">${h(p.surname)} ${h(p.first)} · ${kind === 'A' ? 'αναπληρωτής/τρια' : 'μόνιμος/η'} · προς <b>${h(toText(p))}</b>
      · <button class="link" id="toProf">αλλαγή στοιχείων</button> · <button class="link" id="blank">🖨 κενή αίτηση</button></p>
    <form id="lf">
      <label>1. Τύπος άδειας
        <select name="type" id="lvType" required><option value="">— διαλέξτε —</option>
          ${Object.entries(groups).map(([g, list]) => `<optgroup label="${h(g)}">${list.map(t => `<option value="${t.id}">${h(t.title)}</option>`).join('')}</optgroup>`).join('')}
        </select></label>
      <label id="cw" hidden>Τύπος (ελεύθερο κείμενο, όπως θα γραφτεί) <input name="custom" placeholder="π.χ. ειδική άδεια ..."></label>
      <div id="lvInfo"></div>
      <div id="step2" hidden>
        <div class="row">
          <label>2. Από <input type="date" name="from" id="lvFrom" required></label>
          <label>Έως <input type="date" name="to" id="lvTo"></label>
          <label>Ημερομηνία αίτησης <input type="date" name="submitted" value="${today()}"></label>
        </div>
        <p id="lvCalc" class="calc" hidden></p>
        <label>Πρόσθετο κείμενο <span class="muted">(προαιρετικό — π.χ. για ποιο τέκνο, λόγος)</span> <input name="extra" maxlength="1000"></label>
        <h3>3. Επισυναπτόμενα</h3>
        <div id="lvAtt"></div>
        <label>Άλλα συνημμένα <span class="muted">(ένα σε κάθε γραμμή)</span><textarea name="attOther" rows="2"></textarea></label>
        <button class="primary">${connected(ctx.S) ? 'Αποθήκευση αίτησης' : 'Αποθήκευση και εκτύπωση αίτησης'}</button>
      </div>
    </form></div>`;
  $('#toProf').onclick = () => { sub = 'profile'; viewLeaves(ctx); };
  $('#blank').onclick = () => printBlank();
  const cur = () => L.typeById($('#lvType').value);
  const show = () => {
    const t = cur();
    $('#step2').hidden = !t; $('#cw').hidden = !(t && t.id === 'allo');
    if (!t) { $('#lvInfo').innerHTML = ''; return; }
    const ref = $('#lvFrom').value || today();
    let x = `<table class="kv"><tr><th>Διάρκεια</th><td>${h(t.days)}</td></tr>`;
    if (t.limit) x += `<tr><th>Έχετε πάρει</th><td>${L.usedDays(lv.requests, t, ref)} από ${t.limit} (${L.period(t, ref)[2]})</td></tr>`;
    x += `<tr><th>Εγκρίνει</th><td>${h(t.approver)}</td></tr>`;
    x += `<tr><th>Δικαιολογητικά</th><td>Αίτηση (τυπώνεται από εδώ)${t.docs.map(d => '<br>+ ' + h(d)).join('')}${t.school_docs.length ? `<br><span class="muted">Το σχολείο ετοιμάζει: ${t.school_docs.map(h).join(', ')}</span>` : ''}</td></tr>`;
    if (t.notes.length) x += `<tr><th>Προσοχή</th><td>${t.notes.map(h).join('<br>')}</td></tr>`;
    if (t.law) x += `<tr><th>Νομοθεσία</th><td class="small">${h(t.law)}</td></tr>`;
    if (t.page) x += `<tr><th>Οδηγός</th><td class="muted">Εγχειρίδιο αδειών, σελ. ${t.page}</td></tr>`;
    $('#lvInfo').innerHTML = x + '</table>';
    $('#lvAtt').innerHTML = t.docs.length ? t.docs.map(d => `<label class="inline"><input type="checkbox" name="att" value="${h(d)}" checked> ${h(d)}</label><br>`).join('') : '<span class="muted small">Δεν απαιτούνται άλλα έγγραφα.</span>';
    calc();
  };
  const calc = () => {
    const t = cur(), out = $('#lvCalc');
    if (!t || !$('#lvFrom').value) { out.hidden = true; return null; }
    if (!$('#lvTo').value || $('#lvTo').value < $('#lvFrom').value) $('#lvTo').value = $('#lvFrom').value;
    const from = $('#lvFrom').value, to = $('#lvTo').value;
    out.hidden = false;
    if (t.mode === 'range') { out.className = 'calc ok'; out.textContent = `Διάστημα ${L.dmy(from)} – ${L.dmy(to)}.`; return { days: 0, ret: null }; }
    const n = L.countDays(from, to, t.unit), ret = L.nextWorkday(to);
    let msg = `${n} ${t.unit === 'ημερ' ? 'ημερολογιακές' : 'εργάσιμες'} ημέρες · επιστροφή ${L.DAYNAMES[L.parse(ret).getDay()]} ${L.dmy(ret)}.`, cls = 'calc ok';
    const off = L.offDaysIn(from, to);
    if (off.length && t.unit !== 'ημερ') msg += ` Δεν μετράνε (αργίες): ${off.slice(0, 3).join(', ')}${off.length > 3 ? ' κ.ά.' : '.'}`;
    if (t.unit !== 'ημερ' && n === 0) { msg = 'Οι ημέρες που διαλέξατε είναι όλες μη εργάσιμες.'; cls = 'calc err'; }
    else if (t.limit) { const u = L.usedDays(lv.requests, t, from); if (u + n > t.limit) { msg += ` Μαζί με όσες έχετε ήδη πάρει γίνονται ${u + n}, πάνω από το όριο των ${t.limit}.`; cls = 'calc warn'; } }
    out.className = cls; out.textContent = msg;
    return { days: n, ret };
  };
  $('#lvType').onchange = show;
  $('#lvFrom').onchange = () => { $('#lvTo').value = ''; show(); };
  $('#lvTo').onchange = calc;
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    const t = cur(), f = new FormData(e.target), c = calc();
    if (!t || !c) return;
    if (t.mode !== 'range' && t.unit !== 'ημερ' && c.days < 1) return toast('Οι ημέρες είναι όλες μη εργάσιμες.', 'err');
    let title = t.title, phrase = t.phrase;
    if (t.id === 'allo') { phrase = String(f.get('custom')).trim(); if (!phrase) return toast('Γράψτε τον τύπο της άδειας.', 'err'); title = phrase.charAt(0).toLocaleUpperCase('el') + phrase.slice(1); }
    const att = [...f.getAll('att').map(String), ...String(f.get('attOther')).split('\n').map(x => x.trim()).filter(Boolean)];
    const from = String(f.get('from')), to = String(f.get('to') || from);
    const r = { id: uid(), type: t.id, title, phrase, from, to, days: t.mode === 'range' ? 0 : c.days, ret: t.mode === 'range' ? null : c.ret,
      body: L.body(t, phrase, from, to, c.days, t.mode === 'range' ? null : c.ret, String(f.get('extra'))), att,
      submitted: String(f.get('submitted') || today()), toText: toText(p), own: (p.toMode || 'own') === 'own', snap: { ...p } };
    lv.requests.push(r);
    await ctx.persist();
    if (r.own && connected(ctx.S)) { lastNew = r.id; sub = 'history'; return viewLeaves(ctx); }   // επιλογή: αποστολή ή εκτύπωση
    await printRequest(r, ctx.S);
    sub = 'history'; viewLeaves(ctx);
  };
}

/* ================= Ιστορικό ================= */
function history(ctx, lv) {
  const rows = [...lv.requests].sort((a, b) => b.from.localeCompare(a.from));
  const y = today().slice(0, 4), tot = {};
  for (const r of rows) if (r.from.startsWith(y) && r.days) tot[r.title] = (tot[r.title] || 0) + r.days;
  $('#lvBody').innerHTML = `<div class="card">
    ${(() => { const n = lastNew && lv.requests.find(x => x.id === lastNew); return n ? `<div class="card ask"><h2>Η αίτηση αποθηκεύτηκε</h2>
      <p class="small">${h(n.title)} · ${L.dmy(n.from)}${n.to !== n.from ? ' – ' + L.dmy(n.to) : ''}</p>
      <p class="row"><button class="primary" data-send="${n.id}">📨 Αποστολή στη Διεύθυνση</button><button data-pr="${n.id}">🖨 Εκτύπωση (με QR)</button></p>
      <p class="muted small">Η αποστολή γίνεται κρυπτογραφημένη: την ανοίγει μόνο η Διεύθυνση και σβήνεται από την Πύλη μόλις εκδοθεί η απόφαση.</p></div>` : ''; })()}
    <h2>Οι άδειές μου</h2>
    <p class="muted small">Το ιστορικό μένει μόνο σε αυτή τη συσκευή· χρησιμεύει για τα όρια (π.χ. 10 ημέρες κανονικής) και για επανεκτύπωση.</p>
    ${Object.keys(tot).length ? `<div class="tiles">${Object.entries(tot).map(([k, n]) => `<div class="tile"><b>${n}</b><span>${h(k)} (${y})</span></div>`).join('')}</div>` : ''}
    ${rows.length ? `<div class="scrollx"><table class="grid"><thead><tr><th>Από</th><th>Έως</th><th class="num">Ημ.</th><th>Τύπος</th><th>Προς</th><th></th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${L.dmy(r.from)}</td><td>${L.dmy(r.to)}</td><td class="num">${r.days || '—'}</td><td>${h(r.title)}</td>
        <td class="small muted">${h(r.toText.replace(/^τη Διεύθυνση (του |της )?/, ''))}</td>
        <td class="nowrap">${r.own && r.box ? `<span class="small muted lvst" data-box="${r.box}">📨 εστάλη ${L.dmy(r.sentAt || r.submitted)}</span> ` : r.own && connected(ctx.S) ? `<button class="link" data-send="${r.id}">📨 Στη Διεύθυνση</button> ` : ''}<button class="link" data-pr="${r.id}">🖨 Αίτηση</button> <button class="x" data-del="${r.id}" title="Διαγραφή" aria-label="Διαγραφή">×</button></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">Καμία ακόμα.</p>'}</div>`;
  $$('[data-pr]').forEach(b => b.onclick = () => printRequest(lv.requests.find(r => r.id === b.dataset.pr), ctx.S));
  $$('[data-send]').forEach(b => b.onclick = () => sendReq(ctx, lv.requests.find(r => r.id === b.dataset.send), b));
  // κατάσταση των φακέλων που στάλθηκαν (στάλθηκε / εκδόθηκε απόφαση)
  if ($$('.lvst').length && connected(ctx.S)) portalApi(ctx.S, 'leave_mine').then(j => {
    const by = Object.fromEntries((j.boxes || []).map(x => [String(x.id), x]));
    $$('.lvst').forEach(el => { const x = by[el.dataset.box]; if (x?.done) { el.textContent = '✓ εκδόθηκε απόφαση ' + L.dmy(x.done.slice(0, 10)); el.classList.remove('muted'); el.classList.add('okc'); } });
  }).catch(() => {});
  $$('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('Διαγραφή της αίτησης από το ιστορικό;')) return;
    lv.requests = lv.requests.filter(r => r.id !== b.dataset.del); await ctx.persist(); viewLeaves(ctx);
  });
}

/* ================= Εκτύπωση αίτησης (ίδια διάταξη με την Πύλη) ================= */
function qrSvg(text) {
  const q = qrcode(0, 'M'); q.addData(text, 'Byte'); q.make();
  return q.createSvgTag({ cellSize: 2, margin: 0, scalable: true });
}
async function printRequest(r, S) {
  const s = r.snap, fem = s.gender === 'F';
  const fill = v => v ? `<span class="hw">${h(v).replace(/\n/g, '<br>')}</span>` : '<span class="hw empty">&nbsp;</span>';
  const rel = relLabel(s.kind, fem), showAm = s.kind !== 'A';
  const addr = [s.address1, s.address2].filter(Boolean).join('\n');
  let qr = '';
  if (r.own) {
    try {
      const code = await L.encodeQR({ surname: s.surname, first: s.first, father: s.father, gender: s.gender, kind: s.kind, klados: s.klados,
        type: r.type, title: r.title, phrase: r.phrase, from: r.from, to: r.to, days: r.days, submitted: r.submitted, toText: r.toText });
      qr = `<div class="qr">${qrSvg(code)}<small>Για τη Διεύθυνση: σάρωση για έκδοση απόφασης</small></div>`;
    } catch { /* χωρίς QR */ }
  }
  // ψηφιακή υπογραφή της αίτησης (ίδιο περιεχόμενο με αυτό που στέλνεται στη Διεύθυνση → ίδιο αποτύπωμα)
  let dsig = '';
  if (r.own && S) {
    try {
      const doc = await SIG.sign(S, CTX?.persist || (async () => {}), reqPayload(r));
      const at = new Date(doc.sig.at);
      dsig = `<div class="dsig"><div class="dsig-t">✓ Ψηφιακά υπογεγραμμένη</div>
        <div>από <b>${h(s.surname)} ${h(s.first)}</b> · ${L.dmy(at.toLocaleDateString('sv-SE'))} ${at.toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', hour12: false })}</div>
        <div>Αποτύπωμα: <b class="mono">${await SIG.fingerprint(doc)}</b> · Κλειδί: <span class="mono">${doc.sig.kid.slice(0, 12).toUpperCase()}</span></div>
        <div class="dsig-n">Εσωτερική ψηφιακή υπογραφή της Πύλης Εκπαιδευτικών. Αν αλλάξει οτιδήποτε στην αίτηση, αλλάζει και το αποτύπωμα. Δεν αποτελεί εγκεκριμένη υπογραφή ΑΠΕΔ.</div></div>`;
    } catch { /* χωρίς υπογραφή */ }
  }
  $('#print').className = 'lvprint';
  $('#print').innerHTML = `<div class="lvpage">
    <div class="top"><div>${h(L.DEFAULTS.school)}</div><div class="proto"><div>Αρ. Πρωτ.: <i></i></div><div>Ημερομηνία: <i></i></div></div></div>
    <div class="title">ΑΙΤΗΣΗ</div>
    <div class="sub">χορήγησης άδειας${r.title ? ' — ' + h(r.title.toLocaleLowerCase('el')) : ''}</div>
    <div class="cols"><div>
      <h2>Στοιχεία αιτούντος</h2>
      <div class="fld"><label>Επώνυμο</label>${fill(s.surname)}</div>
      <div class="fld"><label>Όνομα</label>${fill(s.first)}</div>
      <div class="fld"><label>Πατρώνυμο</label>${fill(s.father)}</div>
      <div class="fld"><label>Κλάδος / ειδικότητα</label>${fill(s.klados)}</div>
      ${showAm ? `<div class="two"><div class="fld"><label>Σχέση εργασίας</label>${fill(rel)}</div><div class="fld"><label>Αρ. Μητρώου</label>${fill(s.am)}</div></div>` : `<div class="fld"><label>Σχέση εργασίας</label>${fill(rel)}</div>`}
      <div class="fld"><label>Σχολεία στα οποία υπηρετώ</label>${fill(s.schools || L.DEFAULTS.school)}</div>
      <div class="fld"><label>Ταχ. διεύθυνση</label>${fill(addr)}</div>
      <div class="two"><div class="fld"><label>Τηλέφωνο</label>${fill(s.phone)}</div><div class="fld"><label>Κινητό</label>${fill(s.mobile)}</div></div>
      <div class="fld"><label>E-mail</label>${fill(s.email)}</div>
    </div><div>
      <div class="to"><b>ΠΡΟΣ</b><span>${h(r.toText)}</span></div>
      <p class="subject"><b>Θέμα:</b> «Αίτημα χορήγησης αδείας»</p>
      <p class="lines hw">${h(r.body)}</p>
      <div class="sig"><div class="date">${h(L.DEFAULTS.city)}, <span class="hw">${L.dmy(r.submitted)}</span></div>
        <div class="who">${fem ? 'Η Αιτούσα' : 'Ο Αιτών'}</div><div class="line"></div><span class="n hw">${h(s.surname)} ${h(s.first)}</span></div>
      ${dsig}
    </div></div>
    <div class="bottom">
      <div class="att"><h2>Επισυναπτόμενα δικαιολογητικά</h2>${r.att.length ? `<ul>${r.att.map(a => `<li>${h(a)}</li>`).join('')}</ul>` : '<div>Κανένα</div>'}${qr}</div>
      <div class="office"><b>ΣΥΜΠΛΗΡΩΝΕΤΑΙ ΑΠΟ ΤΗΝ ΥΠΗΡΕΣΙΑ</b><div>☐ Καταχωρήθηκε στο myschool</div><div>☐ Εκδόθηκε απόφαση</div></div>
    </div></div>`;
  window.print();
}
function printBlank() {
  const b = '<span class="blank"></span>';
  $('#print').className = 'lvprint';
  $('#print').innerHTML = `<div class="lvpage">
    <div class="top"><div>${h(L.DEFAULTS.school)}</div><div class="proto"><div>Αρ. Πρωτ.: <i></i></div><div>Ημερομηνία: <i></i></div></div></div>
    <div class="title">ΑΙΤΗΣΗ</div><div class="sub">χορήγησης άδειας</div>
    <div class="cols"><div>
      <h2>Στοιχεία αιτούντος</h2>
      <div class="fld"><label>Επώνυμο</label>${b}</div><div class="fld"><label>Όνομα</label>${b}</div><div class="fld"><label>Πατρώνυμο</label>${b}</div>
      <div class="fld"><label>Κλάδος / ειδικότητα</label>${b}</div>
      <div class="fld ticks"><label>Σχέση εργασίας</label><span>☐ Μόνιμος/η</span><span>☐ Αναπληρωτής/τρια</span></div>
      <div class="fld"><label>Αρ. Μητρώου (μόνο για μόνιμους)</label>${b}</div>
      <div class="fld"><label>Σχολεία στα οποία υπηρετώ</label>${b}</div>
      <div class="fld"><label>Ταχ. διεύθυνση</label>${b}${b}</div>
      <div class="two"><div class="fld"><label>Τηλέφωνο</label>${b}</div><div class="fld"><label>Κινητό</label>${b}</div></div>
      <div class="fld"><label>E-mail</label>${b}</div>
    </div><div>
      <div class="to"><b>ΠΡΟΣ</b><span class="opt">☐ ${h(L.DEFAULTS.toOwn)}</span><span class="opt">☐ ${h(L.DEFAULTS.toSek)}</span><span class="opt">☐ <i></i></span></div>
      <p class="subject"><b>Θέμα:</b> «Αίτημα χορήγησης αδείας»</p>
      <p class="lines empty">&nbsp;</p>
      <div class="sig"><div class="date">${h(L.DEFAULTS.city)}, <i class="dl"></i></div><div class="who">Ο Αιτών / Η Αιτούσα</div><div class="line"></div><span class="n blank"></span></div>
    </div></div>
    <div class="bottom"><div class="att"><h2>Επισυναπτόμενα δικαιολογητικά</h2><ul>${'<li><i></i></li>'.repeat(4)}</ul></div>
      <div class="office"><b>ΣΥΜΠΛΗΡΩΝΕΤΑΙ ΑΠΟ ΤΗΝ ΥΠΗΡΕΣΙΑ</b><div>☐ Καταχωρήθηκε στο myschool</div><div>☐ Εκδόθηκε απόφαση</div></div></div></div>`;
  window.print();
}

/* ================= Διεύθυνση: αποφάσεις ================= */
const decSet = lv => ({ ...L.DEC_SETTINGS, ...lv.decSettings });
const nameKey = r => `${L.proper(r.surname)}|${L.proper(r.first)}`.toLocaleUpperCase('el').normalize('NFD').replace(/[̀-ͯ]/g, '');

function decList(ctx, lv) {
  const rows = [...lv.decisions].sort((a, b) => (b.dec.date || '').localeCompare(a.dec.date || ''));
  $('#lvBody').innerHTML = `${connected(ctx.S) ? '<div class="card" id="lvInbox"><h2>📥 Εισερχόμενες αιτήσεις</h2><p class="muted small">Φόρτωση…</p></div>' : ''}<div class="card">
    <h2>Αποφάσεις χορήγησης άδειας</h2>
    <p class="small">Σαρώστε το <b>QR κάτω αριστερά στην τυπωμένη αίτηση</b>: η απόφαση συμπληρώνεται αυτόματα. Δεν περνάει τίποτα από server.</p>
    <p class="row"><button class="primary" id="scan">📷 Σάρωση QR αίτησης</button>
      <label class="btnlike">🖼 Φωτογραφία QR… <input type="file" id="qrFile" accept="image/*" hidden></label>
      <button id="manual">Χωρίς QR (με το χέρι)</button>
      <button id="dset">Στοιχεία αποφάσεων</button></p>
    <div id="cam" class="cam" hidden><video id="vid" playsinline muted></video><div class="hint">Στρέψτε την κάμερα στο QR της αίτησης.</div></div>
    ${rows.length ? `<div class="scrollx"><table class="grid"><thead><tr><th>Απόφαση</th><th>Αρ. πρωτ.</th><th>Εκπαιδευτικός</th><th>Τύπος</th><th>Από – Έως</th><th></th></tr></thead><tbody>
      ${rows.map(d => `<tr><td>${L.dmy(d.dec.date)}</td><td>${h(d.protocol || '')}</td><td>${h(d.req.surname)} ${h(d.req.first)}</td><td class="small">${h(d.req.title)}</td>
        <td class="small">${L.dmy(d.req.from)}${d.req.to !== d.req.from ? ' – ' + L.dmy(d.req.to) : ''}</td>
        <td class="nowrap"><button class="link" data-ed="${d.id}">Άνοιγμα</button> <button class="link" data-pd="${d.id}">🖨</button> <button class="x" data-dd="${d.id}" aria-label="Διαγραφή">×</button></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">Καμία ακόμα.</p>'}</div>`;
  // εισερχόμενες αιτήσεις από την εφαρμογή (κλειστοί φάκελοι): ανοίγουν μόνο εδώ, με το κλειδί της Διεύθυνσης
  if (connected(ctx.S)) (async () => {
    const box = $('#lvInbox'); if (!box) return;
    try {
      await BOX.ensureDirKey(ctx.S, ctx.persist);
      const j = await portalApi(ctx.S, 'leave_inbox');
      const items = [];
      for (const it of j.items || []) { let req = null; try { req = await BOX.openBox(ctx.S, it.box); } catch { /* */ } items.push({ ...it, req, v: req ? await SIG.verify(ctx.S, it.uid, req) : null }); }
      if (!$('#lvInbox')) return;
      box.innerHTML = `<h2>📥 Εισερχόμενες αιτήσεις</h2>${items.length ? `<ul class="plain">${items.map(it => { const d = lv.decisions.find(x => x.boxId === it.id);
        return `<li class="lv-in"><span class="grow"><b>${h(it.req ? it.req.surname + ' ' + it.req.first : it.from)}</b>${it.req ? ` · ${h(it.req.title)} · ${L.dmy(it.req.from)}${it.req.to !== it.req.from ? ' – ' + L.dmy(it.req.to) : ''}` : ''}
          <br><span class="muted small">στάλθηκε ${L.dmy(it.at.slice(0, 10))} ${it.at.slice(11, 16)}${it.req ? '' : ' · δεν ανοίγει με το κλειδί αυτής της συσκευής'}</span>${it.req ? '<br>' + SIG.sigBadge(it.v) : ''}</span>
          ${it.req ? (d ? `<button data-ed="${d.id}">Συνέχεια</button>` : `<button class="primary" data-inb="${it.id}">Έκδοση απόφασης</button>`) : ''}</li>`; }).join('')}</ul>
        <p class="muted small">Μόλις τυπωθεί η απόφαση, η αίτηση σβήνεται από την Πύλη και ο εκπαιδευτικός ειδοποιείται.</p>`
        : '<p class="muted small">Καμία αίτηση σε αναμονή.</p>'}`;
      $$('[data-inb]', box).forEach(b => b.onclick = () => { const it = items.find(x => String(x.id) === b.dataset.inb); if (!it?.req) return; if (it.v?.st === 'bad' && !confirm('Η ψηφιακή υπογραφή αυτής της αίτησης ΔΕΝ επαληθεύεται (άλλαξε μετά την αποστολή ή δεν είναι του αποστολέα).\n\nΝα συνεχίσετε παρ’ όλα αυτά;')) return; open(it.req, it.id); });
      $$('[data-ed]', box).forEach(b => b.onclick = () => { editDecId = b.dataset.ed; sub = 'decEdit'; viewLeaves(ctx); });
    } catch (e) { box.innerHTML = `<h2>📥 Εισερχόμενες αιτήσεις</h2><p class="warn small">${h(e.message)}</p>`; }
  })();
  const open = (req, boxId) => { const d = { id: uid(), req, protocol: '', dec: null, ...(boxId ? { boxId } : {}) }; lv.decisions.push(d); editDecId = d.id; sub = 'decEdit'; viewLeaves(ctx); };
  $('#dset').onclick = () => { sub = 'decSettings'; viewLeaves(ctx); };
  $('#manual').onclick = () => open({ surname: '', first: '', father: '', gender: 'M', kind: 'M', klados: '', type: 'kanoniki_m', title: 'Κανονική άδεια', phrase: '', from: today(), to: today(), days: 1, submitted: today(), toText: L.DEFAULTS.toOwn, manual: true });
  $('#scan').onclick = () => startScan(async text => { try { open(await L.decodeQR(text)); } catch (e) { toast(e.message, 'err'); } });
  $('#qrFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const text = await decodeImage(f); if (!text) throw new Error('Δεν βρέθηκε QR στη φωτογραφία.'); open(await L.decodeQR(text)); }
    catch (err) { toast(err.message, 'err'); }
  };
  $$('[data-ed]').forEach(b => b.onclick = () => { editDecId = b.dataset.ed; sub = 'decEdit'; viewLeaves(ctx); });
  $$('[data-pd]').forEach(b => b.onclick = () => { const d = lv.decisions.find(x => x.id === b.dataset.pd); if (d?.dec) printDecision(d, decSet(lv)); });
  $$('[data-dd]').forEach(b => b.onclick = async () => { if (!confirm('Διαγραφή της απόφασης από τη συσκευή;')) return; lv.decisions = lv.decisions.filter(x => x.id !== b.dataset.dd); await ctx.persist(); viewLeaves(ctx); });
}

/* σάρωση QR: κάμερα + jsQR (φορτώνεται μόνο όταν χρειαστεί) */
function loadJsQR() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/jsQR.js'; s.onload = () => res(window.jsQR); s.onerror = () => rej(new Error('Δεν φορτώθηκε ο αναγνώστης QR.')); document.head.append(s); });
}
async function decodeCanvas(cv) {
  const jsQR = await loadJsQR();
  const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height);
  const r = jsQR(d.data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
  return r ? r.data : null;
}
async function decodeImage(file) {
  const bmp = await createImageBitmap(file);
  for (const max of [1600, 2600, 1000]) {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const t = await decodeCanvas(cv); if (t) return t;
  }
  return null;
}
async function startScan(onText) {
  try {
    await loadJsQR();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } } });
    const v = $('#vid'); v.srcObject = stream; await v.play(); $('#cam').hidden = false;
    const cv = document.createElement('canvas');
    scan = { stream, timer: setInterval(async () => {
      if (!v.videoWidth) return;
      const k = Math.min(1, 1200 / v.videoWidth); cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k);
      cv.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0, cv.width, cv.height);
      const t = await decodeCanvas(cv);
      if (t) { stopScan(); onText(t); }
    }, 250) };
  } catch (e) { toast(e.message || 'Δεν άνοιξε η κάμερα.', 'err'); }
}
export function stopScan() { if (!scan) return; clearInterval(scan.timer); scan.stream.getTracks().forEach(t => t.stop()); scan = null; }

function decEdit(ctx, lv) {
  const d = lv.decisions.find(x => x.id === editDecId);
  if (!d) { sub = 'dec'; return viewLeaves(ctx); }
  const set = decSet(lv), r = d.req;
  // συνολικές ημέρες ίδιου τύπου του ίδιου εκπαιδευτικού στο έτος, από τις αποφάσεις αυτής της συσκευής (μόνο ως υπόδειξη)
  const hint = ids => lv.decisions.filter(x => x.dec && nameKey(x.req) === nameKey(r) && ids.includes(x.req.type) && x.req.from.slice(0, 4) === r.from.slice(0, 4) && x.req.from <= r.from).reduce((s, x) => s + (+x.req.days || 0), 0);
  const ty = L.typeById(r.type);
  const tplKey = d.dec?.tpl || L.defaultTpl(r.type, r.kind);
  const dec = d.dec || L.buildDecision(r, tplKey, set, hint);
  const spec = L.footerSpec(r, L.decTpl(dec.tpl).footer, hint);
  const ta = (n, v, rows) => `<textarea name="${n}" rows="${rows}">${h(v)}</textarea>`;
  $('#lvBody').innerHTML = `<div class="card">
    <p><button class="link" id="back">← Αποφάσεις</button></p>
    ${r.manual ? `<h2>Στοιχεία αίτησης</h2><form id="rf">
      <div class="row"><label>Επώνυμο <input name="surname" value="${h(r.surname)}" required></label><label>Όνομα <input name="first" value="${h(r.first)}" required></label><label>Πατρώνυμο <input name="father" value="${h(r.father)}"></label></div>
      <div class="row"><label>Φύλο <select name="gender"><option value="M" ${r.gender !== 'F' ? 'selected' : ''}>Ο</option><option value="F" ${r.gender === 'F' ? 'selected' : ''}>Η</option></select></label>
        <label>Σχέση <select name="kind"><option value="M" ${r.kind !== 'A' ? 'selected' : ''}>Μόνιμος/η</option><option value="A" ${r.kind === 'A' ? 'selected' : ''}>Αναπληρωτής/τρια</option></select></label>
        <label>Κλάδος <input name="klados" value="${h(r.klados)}" placeholder="ΠΕ80"></label></div>
      <label>Τύπος <select name="type">${L.types().filter(t => t.who.includes(r.kind)).map(t => `<option value="${t.id}" ${t.id === r.type ? 'selected' : ''}>${h(t.title)}</option>`).join('')}</select></label>
      <div class="row"><label>Από <input type="date" name="from" value="${r.from}"></label><label>Έως <input type="date" name="to" value="${r.to}"></label><label>Ημέρες <input type="number" name="days" value="${r.days}" class="n3"></label><label>Ημ. αίτησης <input type="date" name="submitted" value="${r.submitted}"></label></div>
      <button>Ενημέρωση απόφασης από τα στοιχεία</button></form><hr>` :
    `<p><b>${h(r.surname)} ${h(r.first)}</b> · ${h(r.title)} · ${L.dmy(r.from)}${r.to !== r.from ? ' – ' + L.dmy(r.to) : ''}${r.days ? ' · ' + r.days + ' ημ.' : ''}</p>`}
    ${ty && ty.approver !== 'Σχολική μονάδα' ? `<p class="calc warn">Σύμφωνα με τον οδηγό, αυτή την άδεια την εγκρίνει: ${h(ty.approver)}.</p>` : ''}
    ${dec.autoName ? '<p class="calc warn">Το όνομα δεν ήρθε με τόνους· ελέγξτε το στο κείμενο παρακάτω.</p>' : ''}
    <label>Πρότυπο απόφασης <select id="tpl">${L.decTemplates().map(t => `<option value="${t.key}" ${t.key === dec.tpl ? 'selected' : ''}>${h(t.title)}</option>`).join('')}</select></label>
    <form id="df">
      <div class="row"><label>Αριθμ. πρωτ. <input name="protocol" value="${h(d.protocol || '')}" class="n6"></label>
        <label>Ημερομηνία απόφασης <input type="date" name="date" value="${dec.date}"></label>
        <label>Ημερομηνία αίτησης <input type="date" name="submitted" value="${r.submitted}"></label></div>
      <label>Θέμα <input name="subject" value="${h(dec.subject)}"></label>
      <label>Έχοντας υπόψη <span class="muted">(μία παράγραφος ανά γραμμή· η αίτηση μπαίνει αυτόματα τελευταία)</span>${ta('considerations', dec.considerations.join('\n'), 8)}</label>
      <div class="row"><label class="grow">Όνομα στη γενική <input name="name_gen" value="${h(dec.name_gen)}"></label>
        <label class="grow">Μετά το όνομα <input name="req" value="${h((dec.req || '').trim())}"></label>
        <label>Άρθρο <select name="tou"><option ${dec.tou === 'του' ? 'selected' : ''}>του</option><option ${dec.tou === 'της' ? 'selected' : ''}>της</option></select></label></div>
      <label>Αποφασίζουμε ${ta('body', dec.body, 4)}</label>
      ${Object.keys(spec.fields).length ? `<fieldset class="warnbox"><legend class="warnc">Σύνολα από το myschool (υποχρεωτικά)</legend><div class="row">
        ${Object.entries(spec.fields).map(([k, label]) => `<label>${h(label)} <input type="number" name="cnt_${k}" min="0" max="999" required class="n3" value="${dec.counts?.[k] ?? ''}">
          ${spec.hints[k] != null ? `<span class="muted small">από τις αποφάσεις της συσκευής: ${spec.hints[k]}</span>` : ''}</label>`).join('')}</div></fieldset>`
        : spec.lines.length ? `<p class="muted small">Κάτω από την υπογραφή: ${h(spec.lines.join(' '))}</p>` : ''}
      <label>Κοινοποίηση <span class="muted">(μία γραμμή ανά παραλήπτη)</span>${ta('cc', dec.cc.join('\n'), 3)}</label>
      <p class="row"><button class="primary">Αποθήκευση και εκτύπωση</button></p>
    </form></div>`;
  $('#back').onclick = () => { if (!d.dec) lv.decisions = lv.decisions.filter(x => x.id !== d.id); sub = 'dec'; viewLeaves(ctx); };
  $('#tpl').onchange = e => { if (!confirm('Τα κείμενα θα ξαναγραφτούν από το πρότυπο. Συνέχεια;')) { e.target.value = dec.tpl; return; } d.dec = L.buildDecision(r, e.target.value, set, hint); viewLeaves(ctx); };
  const rf = $('#rf');
  if (rf) rf.onsubmit = e => {
    e.preventDefault();
    const f = new FormData(rf);
    for (const k of ['surname', 'first', 'father', 'gender', 'kind', 'klados', 'type', 'from', 'to', 'submitted']) r[k] = String(f.get(k) || '').trim();
    r.days = +f.get('days') || 0; const t = L.typeById(r.type); r.title = t?.title || r.title; r.phrase = t?.phrase || '';
    d.dec = L.buildDecision(r, L.defaultTpl(r.type, r.kind), set, hint); viewLeaves(ctx);
  };
  $('#df').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), lines = k => String(f.get(k)).split('\n').map(x => x.trim()).filter(Boolean);
    const counts = {};
    for (const k of Object.keys(spec.fields)) counts[k] = +f.get('cnt_' + k);
    d.protocol = String(f.get('protocol')).trim();
    r.submitted = String(f.get('submitted') || r.submitted);
    d.dec = { ...dec, date: String(f.get('date')), subject: String(f.get('subject')), considerations: lines('considerations'), name_gen: String(f.get('name_gen')),
      req: ' ' + String(f.get('req')).trim(), tou: String(f.get('tou')), body: String(f.get('body')), footer_fmt: spec.lines, counts, cc: lines('cc'), autoName: false };
    await ctx.persist();
    printDecision(d, set);
    sub = 'dec'; viewLeaves(ctx);
  };
}

function decSettings(ctx, lv) {
  const set = decSet(lv);
  const F = [['dec_header', 'Κεφαλίδα (μία γραμμή ανά σειρά)', 7], ['dec_school_gen', 'Σχολείο στη γενική («του …»)'], ['dec_address', 'Ταχ. Διεύθυνση'], ['dec_tk', 'ΤΚ – Πόλη'],
    ['dec_info', 'Πληροφορίες'], ['dec_phone', 'Τηλέφωνο'], ['dec_email', 'E-mail'], ['dec_dir_title', 'Υπογραφή (τίτλος)'], ['dec_dir_name', 'Ονοματεπώνυμο'], ['dec_cc', 'Κοινοποίηση (μετά τον εκπαιδευτικό)', 2]];
  $('#lvBody').innerHTML = `<div class="card"><p><button class="link" id="back">← Αποφάσεις</button></p><h2>Στοιχεία αποφάσεων</h2>
    <form id="sf">${F.map(([k, l, rows]) => rows ? `<label>${l}<textarea name="${k}" rows="${rows}">${h(set[k])}</textarea></label>` : `<label>${l} <input name="${k}" value="${h(set[k])}"></label>`).join('')}
    <button class="primary">Αποθήκευση</button></form></div>`;
  $('#back').onclick = () => { sub = 'dec'; viewLeaves(ctx); };
  $('#sf').onsubmit = async e => { e.preventDefault(); for (const [k, v] of new FormData(e.target)) lv.decSettings[k] = String(v); await ctx.persist(); toast('Αποθηκεύτηκε.'); sub = 'dec'; viewLeaves(ctx); };
}

function printDecision(d, set) {
  // αίτηση που ήρθε ως κλειστός φάκελος: με την έκδοση σβήνεται από την Πύλη και ειδοποιείται ο εκπαιδευτικός
  if (d.boxId && !d.boxDone && CTX && connected(CTX.S)) portalApi(CTX.S, 'leave_done', { method: 'POST', body: { id: d.boxId } })
    .then(() => { d.boxDone = true; CTX.persist(); }).catch(() => {});
  const dec = d.dec, r = d.req;
  const cons = [...dec.considerations, L.requestLine(r, dec, d.protocol)];
  const city = set.dec_tk.replace(/^\d+\s*,\s*/, '').trim() || 'Κομοτηνή';
  const foot = L.footerLines(dec);
  $('#print').className = 'decprint';
  $('#print').innerHTML = `<div class="decpage">
    <div class="top"><div>
      <div class="hdr"><img src="data/emblem.png" alt="">${h(set.dec_header).replace(/\n/g, '<br>')}</div>
      <div class="addr"><b>Ταχ.Διεύθυνση:</b><span>${h(set.dec_address)}</span><b>ΤΚ – Πόλη:</b><span>${h(set.dec_tk)}</span>
        <b>Πληροφορίες:</b><span>${h(set.dec_info)}</span><b>Τηλέφωνο:</b><span>${h(set.dec_phone)}</span><b>E-mail:</b><span>${h(set.dec_email)}</span></div>
    </div><div><div class="meta"><b>${h(city)}:</b><span>${L.dmy(dec.date)}</span><b>Αριθμ.πρωτ:</b><span>${h(d.protocol || '……')}</span></div></div></div>
    <div class="apof">ΑΠΟΦΑΣΗ</div>
    <p class="subject">ΘΕΜΑ: «${h(dec.subject)}»</p>
    <p class="lbl">Έχοντας υπόψη:</p>
    <ol>${cons.map(c => `<li>${h(c)}</li>`).join('')}</ol>
    <p class="apofas">Α π ο φ α σ ί ζ ο υ μ ε</p>
    <p class="body">${h(dec.body)}</p>
    <div class="sig">${h(set.dec_dir_title)}<div class="n">${h(set.dec_dir_name)}</div></div>
    ${foot.length ? `<div class="foot">${foot.map(f => `<div>${h(f)}</div>`).join('')}</div>` : ''}
    ${dec.cc.length ? `<div class="cc"><u>Κοινοποίηση</u><ol>${dec.cc.map(c => `<li>${h(c)}</li>`).join('')}</ol></div>` : ''}
  </div>`;
  // περιμένουμε να φορτώσει το εθνόσημο πριν την εκτύπωση
  const img = $('#print img');
  if (img && !img.complete) img.onload = img.onerror = () => window.print(); else window.print();
}
