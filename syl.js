// 📖 Διδαχθείσα ύλη: ποιες ενότητες του βιβλίου διδάχτηκαν σε κάθε τμήμα (παρακολουθήσεις της Πύλης).
// Οι παρακολουθήσεις (βιβλίο + τμήμα, ύλη Υπουργείου, ώρες) στήνονται στη σελίδα «Διδαχθείσα ύλη» της Πύλης·
// εδώ σημειώνονται γρήγορα, μετά το μάθημα, οι ενότητες που διδάχτηκαν. Δεν αφορά μαθητές.
import { $, $$, h, today, fmtDate, dayName, toast } from './util.js';
import { portalApi, connected, portalOf } from './portal.js';
import { hlLeft } from './hl.js';

const short = d => fmtDate(d).slice(0, 5);

/** Φόρτωση από την Πύλη (με αντίγραφο στη συσκευή για χρήση χωρίς internet) */
export async function loadSyl(S, persist, force) {
  const P = portalOf(S);
  if (!force && P.syl && Date.now() - (P.syl.at || 0) < 60 * 1000) return P.syl;
  const j = await portalApi(S, 'syl');
  P.syl = { at: Date.now(), tracks: j.tracks || [] };
  persist();
  return P.syl;
}
/** Υπάρχει παρακολούθηση ύλης για αυτό το μάθημα του ωρολογίου («ΜΑΘΗΜΑ|τμήματα»); null = άγνωστο ακόμη */
export const sylFor = (S, k) => { const P = portalOf(S); return P.syl ? P.syl.tracks.find(t => t.rows.includes(k)) || false : null; };

const pct = t => { const all = t.leaves.reduce((s, x) => s + x.w, 0) || 1; return Math.round(100 * t.leaves.filter(x => x.done).reduce((s, x) => s + x.w, 0) / all); };
const bar = p => `<span class="syl-bar"><span style="width:${p}%"></span></span>`;

export async function viewSyl(ctx) {
  const { S, persist, UI, goSettings } = ctx;
  const main = $('#main');
  if (!connected(S) && !portalOf(S).syl) {
    main.innerHTML = '<div class="card"><h2>📖 Διδαχθείσα ύλη</h2><p>Χρειάζεται σύνδεση με την Πύλη.</p><p><button class="primary" id="goConn">Σύνδεση</button></p></div>';
    $('#goConn').onclick = goSettings; return;
  }
  if (!portalOf(S).syl) main.innerHTML = '<div class="card"><p class="muted">Φόρτωση…</p></div>';
  let C, offline = '';
  try { C = connected(S) ? await loadSyl(S, persist, UI.sylReload) : portalOf(S).syl; }
  catch (e) { C = portalOf(S).syl; offline = e.message; if (!C) { main.innerHTML = `<div class="card"><p class="warn">${h(e.message)}</p></div>`; return; } }
  UI.sylReload = false;
  if (UI.sylKey && !UI.sylTr) { const t = C.tracks.find(x => x.rows.includes(UI.sylKey)); if (t) UI.sylTr = t.id; }
  const tr = UI.sylTr && C.tracks.find(x => x.id === UI.sylTr);
  if (tr) return track(ctx, C, tr, offline);
  const back = UI.back ? `<p><button class="link" id="sylBack">← Πίσω</button></p>` : '';
  main.innerHTML = `
    ${offline ? `<p class="warn small">${h(offline)} Δείχνονται τα τελευταία στοιχεία.</p>` : ''}
    ${UI.sylKey ? `<div class="card ask"><p>Για το μάθημα <b>${h(UI.sylKey.replace('|', ' · '))}</b> δεν υπάρχει παρακολούθηση ύλης.</p>
      <p class="small">Στήνεται μία φορά από την Πύλη: «🏫 Πύλη» → «Διδαχθείσα ύλη» → νέα παρακολούθηση (βιβλίο και τμήμα).</p>${back}</div>` : ''}
    <div class="card"><h2>📖 Διδαχθείσα ύλη</h2>
      ${C.tracks.length ? `<div class="syl-list">${C.tracks.map(t => { const p = pct(t), nx = t.leaves.find(x => !x.done); return `
        <button class="syl-t" data-id="${t.id}"><b>${h(t.secs)}</b> · ${h(t.title)}
          <span class="row small">${bar(p)} <span>${p}%</span></span>
          <span class="muted small">${nx ? 'Επόμενη: ' + h(nx.t) : '✓ Ολοκληρώθηκε'}</span></button>`; }).join('')}</div>`
      : '<p class="muted">Δεν έχετε ακόμη παρακολουθήσεις ύλης. Στήνονται από την Πύλη: «🏫 Πύλη» → «Διδαχθείσα ύλη».</p>'}
      <p class="muted small">Βιβλία, ύλη Υπουργείου και ώρες ανά ενότητα ρυθμίζονται στη σελίδα της Πύλης. ${connected(S) ? '<button class="link" id="sylRe">Ανανέωση</button>' : ''}</p>
    </div>`;
  $$('.syl-t').forEach(b => b.onclick = () => { UI.sylTr = +b.dataset.id; viewSyl(ctx); window.scrollTo(0, 0); });
  if ($('#sylRe')) $('#sylRe').onclick = () => { UI.sylReload = true; viewSyl(ctx); };
  if ($('#sylBack')) $('#sylBack').onclick = () => ctx.back();
}

function track(ctx, C, t, offline) {
  const { S, UI } = ctx;
  const d = UI.sylDate || today();
  const p = pct(t), nDone = t.leaves.filter(x => x.done).length;
  const next = t.leaves.find(x => !x.done);
  const chs = []; for (const x of t.leaves) { const last = chs[chs.length - 1]; if (!last || last.ch !== x.ch) chs.push({ ch: x.ch, items: [x] }); else last.items.push(x); }
  const open = c => next && c.items.includes(next);
  $('#main').innerHTML = `
    ${offline ? `<p class="warn small">${h(offline)} Χωρίς σύνδεση δεν γίνεται καταχώρηση.</p>` : ''}
    <div class="card">
      <p><button class="link" id="sylUp">← ${UI.back === 'today' && UI.sylKey ? 'Σήμερα' : 'Όλες οι παρακολουθήσεις'}</button></p>
      <h2>${h(t.secs)} · ${h(t.title)}</h2>
      <p class="row small">${bar(p)} <span><b>${p}%</b> · ${nDone} από ${t.leaves.length} ενότητες</span></p>
      ${(() => { const L = hlLeft(S, t.rows); return L ? `<p class="small">⏳ Μένουν <b>${L.left}</b> ώρες μέχρι ${short(L.end)} για ${t.leaves.length - nDone} ενότητες.</p>` : ''; })()}
      <label class="small">Ημερομηνία μαθήματος <input type="date" id="sylD" value="${d}" max="${today()}"></label>
      <p class="muted small">Τσεκάρετε τις ενότητες που διδάχτηκαν${d === today() ? ' σήμερα' : ' την ' + h(dayName(d)) + ' ' + short(d)}.</p>
    </div>
    <div class="card syl-chs">
      ${chs.map(c => `<details ${open(c) ? 'open' : ''}><summary><b>${h(c.ch || 'Ενότητες')}</b> <span class="muted small">${c.items.filter(x => x.done).length}/${c.items.length}</span></summary>
        <ul class="plain">${c.items.map(x => x.done
          ? `<li class="syl-i done"><span>✓ ${h(x.t)} <span class="muted small">${short(x.done)}</span></span><button class="link small sylUndo" data-id="${x.id}">αναίρεση</button></li>`
          : `<li class="syl-i ${x === next ? 'next' : ''}"><label class="inline"><input type="checkbox" class="sylC" value="${x.id}"> ${h(x.t)}${x === next ? ' <span class="chip">επόμενη</span>' : ''}</label></li>`).join('')}</ul></details>`).join('')}
    </div>
    <div class="syl-save"><button class="primary" id="sylGo" disabled>Καταχώρηση</button></div>`;
  const go = $('#sylGo');
  const upd = () => { const n = $$('.sylC:checked').length; go.disabled = !n || !connected(S); go.textContent = n ? `Καταχώρηση (${n})` : 'Τσεκάρετε ενότητες'; };
  $$('.sylC').forEach(c => c.onchange = upd); upd();
  $('#sylD').onchange = e => { UI.sylDate = e.target.value || today(); track(ctx, C, t, offline); };
  $('#sylUp').onclick = () => { if (UI.back === 'today' && UI.sylKey) return ctx.back(); UI.sylTr = null; UI.sylKey = null; viewSyl(ctx); };
  const send = async (body, btn) => {
    btn.disabled = true;
    try { const r = await portalApi(S, 'syl_done', { method: 'POST', body: { tr: t.id, ...body } }); toast(r.message); UI.sylReload = true; await viewSyl(ctx); }
    catch (e) { toast(e.message, 'err'); btn.disabled = false; }
  };
  go.onclick = () => send({ ids: $$('.sylC:checked').map(c => +c.value), d: $('#sylD').value || today() }, go);
  $$('.sylUndo').forEach(b => b.onclick = () => { if (confirm('Η ενότητα να σημειωθεί ως μη διδαγμένη;')) send({ ids: [+b.dataset.id], undo: true }, b); });
}
