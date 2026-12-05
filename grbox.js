// Βαθμολογίες προς τον καταχωρητή σε «κλειστό φάκελο»: κρυπτογράφηση στη συσκευή του καθηγητή με το δημόσιο
// κλειδί του καταχωρητή (RSA-OAEP 2048 + AES-GCM 256). Ο φάκελος έχει μόνο ΑΜ → βαθμό (όχι ονόματα)· η Πύλη
// δεν μπορεί να τον ανοίξει και σβήνει το περιεχόμενο μόλις ο καταχωρητής τον παραλάβει.
import { portalApi, connected } from './portal.js';
import { $, $$, h, toast, download, pickFile, fmtDate, PERIODS } from './util.js';
import { parseGradeTemplate, fillGradeTemplate } from './xls.js';
import { sign, verify, sigBadge } from './sig.js';

const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };
const b64 = buf => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const enc = new TextEncoder(), dec = new TextDecoder();
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const when = s => s ? `${fmtDate(s.slice(0, 10)).slice(0, 5)} ${s.slice(11, 16)}` : '';
let info = null, keySent = '';

/** Ποιος είναι ο καταχωρητής (με προσωρινή μνήμη) */
export async function regInfo(S, force = false) {
  if (!connected(S)) return null;
  if (!info || force) info = await portalApi(S, 'gr_reg');
  return info;
}

/** Καταχωρητής: δημιουργεί (μία φορά) το ζεύγος κλειδιών και στέλνει το δημόσιο στην Πύλη */
export async function ensureRegKey(S, persist) {
  const I = await regInfo(S); if (!I?.me) return;
  if (!S.grReg) {
    const kp = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
    S.grReg = { pub: await crypto.subtle.exportKey('jwk', kp.publicKey), priv: await crypto.subtle.exportKey('jwk', kp.privateKey), at: new Date().toISOString() };
    await persist();
  }
  const pub = JSON.stringify(S.grReg.pub);
  if (I.pub !== pub && keySent !== pub) { await portalApi(S, 'gr_key_set', { method: 'POST', body: { pub } }); keySent = pub; info = null; }
}

async function seal(pubJson, payload) {
  const raw = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(JSON.stringify(payload)));
  const pk = await crypto.subtle.importKey('jwk', JSON.parse(pubJson), RSA, false, ['encrypt']);
  return JSON.stringify({ v: 1, iv: b64(iv), ct: b64(ct), keys: { reg: b64(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pk, raw)) } });
}
export async function openBox(S, box) {
  const priv = S.grReg?.priv; if (!priv) return null;
  const pk = await crypto.subtle.importKey('jwk', priv, RSA, false, ['decrypt']);
  const f = JSON.parse(box);
  for (const w of Object.values(f.keys || {})) {
    try {
      const raw = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, pk, unb64(w));
      const k = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
      return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, k, unb64(f.ct))));
    } catch { /* άλλο κλειδί */ }
  }
  return null;
}

/* ================= Καθηγητής: αποστολή από τους «Βαθμούς» ================= */
const sentKey = (c, p) => c.id + '|' + p;

/** Κουτί κάτω από τον πίνακα βαθμών */
export function sendBoxHtml(S, c, p) {
  if (!connected(S)) return '';
  const s = (S.grSent ||= {})[sentKey(c, p)];
  return `<p class="small muted" id="grSt">${s ? `Στάλθηκε ${when(s.at)} · ${s.n} βαθμοί` : ''}</p>`;
}
export function bindSendBox({ S, persist }, c, p, G, label, rerender) {
  const b = $('#grSend'); if (!b) return;
  const s = (S.grSent ||= {})[sentKey(c, p)];
  if (s?.id) portalApi(S, 'gr_mine').then(j => {
    const x = (j.boxes || []).find(y => +y.id === +s.id);
    if (x?.done && $('#grSt')) { $('#grSt').innerHTML = `<span class="okc">✓ Ο καταχωρητής την πέρασε ${when(x.done)}</span>`; }
  }).catch(() => {});
  b.onclick = async () => {
    const grades = Object.fromEntries(Object.entries(G).filter(([, v]) => Number.isInteger(v)));
    const n = Object.keys(grades).length;
    if (!n) return toast('Δεν έχετε περάσει βαθμούς.', 'err');
    b.disabled = true;
    try {
      const I = await regInfo(S, true);
      if (!I?.reg) throw new Error('Δεν έχει οριστεί ακόμη καταχωρητής βαθμολογίας. Ρωτήστε τον διαχειριστή.');
      if (!I.pub) throw new Error(`Ο καταχωρητής (${I.reg.name}) δεν έχει ανοίξει ακόμη την εφαρμογή για να ενεργοποιηθεί η παραλαβή.`);
      const again = s ? '\n\nΈχει ήδη σταλεί μία φορά· θα σταλεί η νέα έκδοση και θα ισχύσει αυτή.' : '';
      if (!confirm(`Αποστολή ${n} βαθμών στον καταχωρητή (${I.reg.name});\n${label} · ${PERIODS[p] || p}\n\nΣτέλνονται κρυπτογραφημένοι, μόνο ΑΜ και βαθμός· τους ανοίγει μόνο ο καταχωρητής.${again}`)) { b.disabled = false; return; }
      const box = await seal(I.pub, await sign(S, persist, { v: 1, course: c.title, label, period: p, teacher: S.teacher.name, grades }));
      const r = await portalApi(S, 'gr_send', { method: 'POST', body: { box, label: `${label} · ${PERIODS[p] || p}` } });
      S.grSent[sentKey(c, p)] = { id: r.id, at: new Date().toLocaleString('sv-SE').slice(0, 16), n };
      await persist();
      toast(r.message || 'Στάλθηκε.');
    } catch (e) { toast(e.message, 'err'); }
    rerender();
  };
}

/* ================= Ρυθμίσεις: καταχωρητής και επιλογή του από τον διαχειριστή ================= */
export const regCardHtml = S => connected(S) ? '<div id="grReg"></div>' : '';

export async function fillRegCard(ctx) {
  const { S, persist } = ctx;
  const box = $('#grReg'); if (!box) return;
  let I;
  try { I = await regInfo(S, true); } catch { return; }
  if (!I) return;
  let html = '';
  if (I.admin) {
    html += `<div class="card"><h2>Καταχωρητής βαθμολογίας</h2>
      <p class="small">Σε αυτόν στέλνουν οι καθηγητές τους βαθμούς από την εφαρμογή. ${I.reg ? `Τώρα: <b>${h(I.reg.name)}</b>${I.pub ? '' : ' <span class="warnc">(δεν έχει ανοίξει ακόμη την εφαρμογή)</span>'}` : '<span class="warnc">Δεν έχει οριστεί.</span>'}</p>
      <p class="row"><select id="grUsr"><option value="0">— κανείς —</option></select><button id="grUsrSave">Ορισμός</button></p></div>`;
  }
  if (I.me) html += `<div class="card" id="grInbox"><h2>📥 Βαθμολογίες που ήρθαν</h2><p class="muted small">Φόρτωση…</p></div>`;
  box.innerHTML = html;
  if (I.admin) {
    portalApi(S, 'gr_users').then(j => {
      const sel = $('#grUsr'); if (!sel) return;
      sel.innerHTML += (j.users || []).map(u => `<option value="${u.id}" ${I.reg && +I.reg.id === +u.id ? 'selected' : ''}>${h(u.name)}</option>`).join('');
    }).catch(() => {});
    $('#grUsrSave').onclick = async () => {
      try { await portalApi(S, 'gr_registrar_set', { method: 'POST', body: { user_id: +$('#grUsr').value } }); toast('Ορίστηκε.'); fillRegCard(ctx); }
      catch (e) { toast(e.message, 'err'); }
    };
  }
  if (I.me) inbox(ctx);
}

async function inbox(ctx) {
  const { S, persist } = ctx;
  const card = $('#grInbox'); if (!card) return;
  let items = [];
  try {
    await ensureRegKey(S, persist);
    const j = await portalApi(S, 'gr_inbox');
    for (const it of j.items || []) { let d = null; try { d = await openBox(S, it.box); } catch { /* */ } items.push({ ...it, d, v: d ? await verify(S, it.uid, d) : null }); }
  } catch (e) { card.innerHTML = `<h2>📥 Βαθμολογίες που ήρθαν</h2><p class="warn small">${h(e.message)}</p>`; return; }
  if (!$('#grInbox')) return;
  const ok = items.filter(x => x.d);
  card.innerHTML = `<h2>📥 Βαθμολογίες που ήρθαν</h2>
    ${ok.length ? `<ul class="plain">${ok.map(x => `<li class="row"><span class="grow"><b>${h(x.d.label || x.label)}</b> · ${h(PERIODS[x.d.period] || '')}<br>
      <span class="muted small">${h(x.from)} · ${Object.keys(x.d.grades || {}).length} βαθμοί · ${when(x.at)}</span><br>${sigBadge(x.v)}</span><button class="link" data-grdone="${x.id}">Ολοκληρώθηκε</button></li>`).join('')}</ul>
      <p class="small">Διαλέξτε το πρότυπο βαθμολογίας μιας τάξης (187.xls από το myschool): μπαίνουν σε αυτό όλοι οι βαθμοί που αφορούν μαθητές της, στη στήλη κάθε μαθήματος.</p>
      <p><button class="primary" id="grFill">Συμπλήρωση προτύπου τάξης…</button></p>`
    : '<p class="muted small">Καμία βαθμολογία σε αναμονή.</p>'}
    ${items.length > ok.length ? `<p class="warnc small">${items.length - ok.length} φάκελοι δεν ανοίγουν με το κλειδί αυτής της συσκευής (στάλθηκαν πριν ενεργοποιηθεί;).</p>` : ''}`;
  if ($('#grFill')) $('#grFill').onclick = () => fillFlow(ctx, ok);
  $$('[data-grdone]', card).forEach(b => b.onclick = async () => {
    if (!confirm('Να σημειωθεί ως παραληφθείσα; Σβήνεται από την Πύλη και ο καθηγητής ειδοποιείται.')) return;
    try { await portalApi(S, 'gr_done', { method: 'POST', body: { ids: [+b.dataset.grdone] } }); } catch (e) { return toast(e.message, 'err'); }
    inbox(ctx);
  });
}

async function fillFlow(ctx, items) {
  const { S } = ctx;
  const file = await pickFile('.xls,.xlsx'); if (!file) return;
  let tpl; try { tpl = await parseGradeTemplate(file); } catch (e) { return toast(e.message, 'err'); }
  const bad = items.filter(x => x.v?.st === 'bad').length;
  if (bad) toast(`${bad} βαθμολογίες έχουν υπογραφή που δεν επαληθεύεται και δεν μπαίνουν στο αρχείο.`, 'err');
  const rows = items.filter(x => x.v?.st !== 'bad').map(x => ({ x, n: Object.keys(x.d.grades || {}).filter(am => tpl.ams.has(am)).length })).filter(r => r.n);
  if (!rows.length) return toast(`Καμία από τις βαθμολογίες δεν αφορά μαθητές της τάξης ${tpl.tax || 'του αρχείου'}.`, 'err');
  const guess = t => { const a = norm(t); const c = tpl.cols.find(x => norm(x.title) === a) || tpl.cols.find(x => norm(x.title).includes(a) || a.includes(norm(x.title))); return c ? c.c : ''; };
  const card = $('#grInbox');
  card.innerHTML = `<h2>Πρότυπο ${h(tpl.tax || file.name)}</h2>
    <p class="small">Ελέγξτε σε ποια στήλη του προτύπου μπαίνει κάθε βαθμολογία.</p>
    ${rows.map((r, i) => `<label class="small"><b>${h(r.x.d.label || r.x.label)}</b> · ${h(r.x.from)} · ${r.n} μαθητές της τάξης
      <select data-i="${i}"><option value="">— να μη μπει —</option>${tpl.cols.map(c => `<option value="${c.c}" ${String(guess(r.x.d.course)) === String(c.c) ? 'selected' : ''}>${h(c.title)}</option>`).join('')}</select></label>`).join('')}
    <p class="row"><button class="primary" id="grGo">⬇ Δημιουργία αρχείου</button><button id="grCancel">Άκυρο</button></p>`;
  $('#grCancel').onclick = () => inbox(ctx);
  $('#grGo').onclick = async () => {
    const pick = $$('select[data-i]', card).map(s => ({ r: rows[+s.dataset.i], col: s.value })).filter(p => p.col !== '');
    if (!pick.length) return toast('Δεν διαλέξατε καμία στήλη.', 'err');
    const cols = pick.map(p => p.col);
    if (new Set(cols).size < cols.length && !confirm('Δύο βαθμολογίες πάνε στην ίδια στήλη· η δεύτερη θα γράψει πάνω στην πρώτη. Συνέχεια;')) return;
    let f = file, total = 0;
    try {
      for (const p of pick) {
        const { blob, filled } = await fillGradeTemplate(f, Number(p.col), p.r.x.d.grades);
        f = new File([blob], file.name, { type: blob.type }); total += filled;
      }
    } catch (e) { return toast(e.message, 'err'); }
    download(file.name.replace(/\.xlsx?$/i, '') + '_συμπληρωμένο.xls', f);
    toast(`Γράφτηκαν ${total} βαθμοί σε ${pick.length} στήλες.`);
    // ολοκληρώνονται μόνο όσες μπήκαν ολόκληρες· όσες έχουν και μαθητές άλλης τάξης μένουν για το επόμενο πρότυπο
    const full = pick.filter(p => p.r.n === Object.keys(p.r.x.d.grades || {}).length), part = pick.length - full.length;
    if (full.length && confirm(`Κατέβηκε το αρχείο για το myschool.\n\nΝα σημειωθούν ${full.length} βαθμολογίες ως παραληφθείσες; Σβήνονται από την Πύλη και οι καθηγητές ειδοποιούνται.` + (part ? `\n(${part} έχουν και μαθητές άλλης τάξης· μένουν για το επόμενο πρότυπο.)` : ''))) {
      try { await portalApi(S, 'gr_done', { method: 'POST', body: { ids: full.map(p => p.r.x.id) } }); } catch (e) { toast(e.message, 'err'); }
    }
    inbox(ctx);
  };
}
