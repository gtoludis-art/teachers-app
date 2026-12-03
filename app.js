import { store } from './store.js';

/* ---------- κατάσταση ---------- */
const EMPTY = () => ({ v: 1, teacher: { name: '' }, sections: [], students: [], createdAt: new Date().toISOString() });
let S = null;          // τα δεδομένα (αποκρυπτογραφημένα, μόνο στη μνήμη)
let view = 'sections';
let openSection = null;

const $ = (sel, el = document) => el.querySelector(sel);
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => crypto.randomUUID().slice(0, 8);
// ονόματα μαθητών: κεφαλαία χωρίς τόνους (όπως στο myschool)
const upper = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const byName = (a, b) => (a.surname + ' ' + a.first).localeCompare(b.surname + ' ' + b.first, 'el');

async function persist() { await store.save(S); }

function toast(msg, kind = 'ok') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 3500);
}

/* ---------- οθόνες εισόδου ---------- */
function screenSetup() {
  $('#app').innerHTML = `
    <div class="card narrow">
      <h1>Βαθμολόγιο</h1>
      <p>Τα στοιχεία των μαθητών σας μένουν <b>μόνο σε αυτή τη συσκευή</b>, κρυπτογραφημένα με τον κωδικό σας. Δεν στέλνονται πουθενά.</p>
      <form id="f">
        <label>Ονοματεπώνυμο εκπαιδευτικού <input name="name" required autocomplete="name"></label>
        <label>Κωδικός <input name="p1" type="password" minlength="8" required autocomplete="new-password"></label>
        <label>Ξανά ο κωδικός <input name="p2" type="password" minlength="8" required autocomplete="new-password"></label>
        <p class="warn">Αν ξεχάσετε τον κωδικό, τα δεδομένα <b>δεν ανακτώνται</b>. Σημειώστε τον κάπου ασφαλές.</p>
        <button class="primary">Δημιουργία</button>
      </form>
      <p class="muted small">Έχετε ήδη αντίγραφο από άλλη συσκευή; <a href="#" id="restore">Επαναφορά από αντίγραφο</a></p>
    </div>`;
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (f.get('p1') !== f.get('p2')) return toast('Οι κωδικοί δεν ταιριάζουν.', 'err');
    S = EMPTY();
    S.teacher.name = String(f.get('name')).trim();
    await store.create(String(f.get('p1')), S);
    render();
  };
  $('#restore').onclick = e => { e.preventDefault(); restoreFlow(true); };
}

function screenUnlock() {
  $('#app').innerHTML = `
    <div class="card narrow">
      <h1>Βαθμολόγιο</h1>
      <form id="f">
        <label>Κωδικός <input name="p" type="password" required autofocus autocomplete="current-password"></label>
        <button class="primary">Άνοιγμα</button>
      </form>
    </div>`;
  $('#f').onsubmit = async e => {
    e.preventDefault();
    try {
      S = await store.unlock(String(new FormData(e.target).get('p')));
      render();
    } catch (err) { toast(err.message, 'err'); }
  };
}

/* ---------- κύρια οθόνη ---------- */
const TABS = { sections: 'Τμήματα', absences: 'Απουσίες', grades: 'Βαθμοί', settings: 'Ρυθμίσεις' };

function render() {
  if (!store.isOpen()) return store.exists().then(x => x ? screenUnlock() : screenSetup());
  $('#app').innerHTML = `
    <header class="top">
      <b>Βαθμολόγιο</b><span class="muted small">${h(S.teacher.name)}</span>
      <button id="lock" class="ghost" title="Κλείδωμα">🔒</button>
    </header>
    <nav class="tabs">${Object.entries(TABS).map(([k, l]) => `<button data-v="${k}" class="${k === view ? 'on' : ''}">${l}</button>`).join('')}</nav>
    <main id="main"></main>`;
  $('#lock').onclick = () => { store.lock(); S = null; render(); };
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { view = b.dataset.v; openSection = null; render(); });
  ({ sections: viewSections, absences: viewSoon, grades: viewSoon, settings: viewSettings })[view]();
}

function viewSoon() {
  $('#main').innerHTML = `<div class="card"><p>Έρχεται στην επόμενη έκδοση.</p></div>`;
}

/* ----- Τμήματα & μαθητές ----- */
function viewSections() {
  if (openSection) return viewSection(openSection);
  const count = id => S.students.filter(s => s.sectionId === id).length;
  $('#main').innerHTML = `
    <div class="card">
      <h2>Τα τμήματά μου</h2>
      ${S.sections.length ? `<ul class="list">${S.sections.map(s => `
        <li><button class="link" data-id="${s.id}">${h(s.name)}</button><span class="muted small">${count(s.id)} μαθητές</span></li>`).join('')}</ul>`
        : '<p class="muted">Δεν έχετε τμήματα ακόμα.</p>'}
      <form id="add" class="row">
        <input name="name" placeholder="π.χ. Β1 ή Γ2-ΓΟΔ" required>
        <button class="primary">Προσθήκη τμήματος</button>
      </form>
      ${S.sections.length ? '' : '<p class="small"><a href="#" id="demo">Φόρτωση δοκιμαστικών δεδομένων</a> (ψεύτικοι μαθητές, για να δείτε πώς δουλεύει)</p>'}
    </div>`;
  document.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { openSection = b.dataset.id; render(); });
  $('#add').onsubmit = async e => {
    e.preventDefault();
    const name = String(new FormData(e.target).get('name')).trim().toUpperCase();
    if (S.sections.some(s => s.name === name)) return toast('Υπάρχει ήδη τμήμα με αυτό το όνομα.', 'err');
    S.sections.push({ id: uid(), name });
    await persist(); render();
  };
  const demo = $('#demo');
  if (demo) demo.onclick = async e => { e.preventDefault(); loadDemo(); await persist(); render(); };
}

function viewSection(id) {
  const sec = S.sections.find(s => s.id === id);
  if (!sec) { openSection = null; return render(); }
  const list = S.students.filter(s => s.sectionId === id).sort(byName);
  $('#main').innerHTML = `
    <div class="card">
      <p><button class="link" id="back">← Τμήματα</button></p>
      <h2>${h(sec.name)} <span class="muted small">${list.length} μαθητές</span></h2>
      ${list.length ? `<table class="grid"><thead><tr><th>#</th><th>Α.Μ.</th><th>Ονοματεπώνυμο</th><th></th></tr></thead><tbody>
        ${list.map((s, i) => `<tr><td>${i + 1}</td><td>${h(s.am)}</td><td>${h(s.surname)} ${h(s.first)}</td>
          <td><button class="x" data-del="${s.id}" title="Αφαίρεση">×</button></td></tr>`).join('')}
      </tbody></table>` : '<p class="muted">Δεν υπάρχουν μαθητές.</p>'}
      <details ${list.length ? '' : 'open'}>
        <summary>Προσθήκη μαθητών</summary>
        <p class="small muted">Επικολλήστε μία γραμμή ανά μαθητή: <code>Α.Μ. ; Επώνυμο ; Όνομα</code> (το διαχωριστικό μπορεί να είναι ; , ή Tab — π.χ. αντιγραφή στηλών από Excel/Calc).</p>
        <textarea id="paste" rows="6" placeholder="1234;ΠΑΠΑΔΟΠΟΥΛΟΣ;ΓΙΩΡΓΟΣ"></textarea>
        <button class="primary" id="addSt">Προσθήκη</button>
      </details>
      <p class="danger-zone"><button class="danger" id="delSec">Διαγραφή τμήματος</button></p>
    </div>`;
  $('#back').onclick = () => { openSection = null; render(); };
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('Αφαίρεση του μαθητή από το τμήμα;')) return;
    S.students = S.students.filter(s => s.id !== b.dataset.del);
    await persist(); render();
  });
  $('#addSt').onclick = async () => {
    const { added, skipped } = parseStudents($('#paste').value, id);
    await persist(); render();
    toast(`Προστέθηκαν ${added} μαθητές` + (skipped ? ` · ${skipped} γραμμές αγνοήθηκαν` : ''), skipped ? 'warn' : 'ok');
  };
  $('#delSec').onclick = async () => {
    if (!confirm(`Διαγραφή του τμήματος ${sec.name} και των μαθητών του από τη συσκευή;`)) return;
    S.sections = S.sections.filter(s => s.id !== id);
    S.students = S.students.filter(s => s.sectionId !== id);
    openSection = null; await persist(); render();
  };
}

function parseStudents(text, sectionId) {
  let added = 0, skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\t|;|,/).map(x => x.trim()).filter(Boolean);
    const am = parts[0];
    if (parts.length < 3 || !/^\d{1,10}$/.test(am)) { skipped++; continue; }
    if (S.students.some(s => s.sectionId === sectionId && s.am === am)) { skipped++; continue; }
    S.students.push({ id: uid(), am, surname: upper(parts[1]), first: upper(parts[2]), sectionId });
    added++;
  }
  return { added, skipped };
}

function loadDemo() {
  const sur = ['ΑΛΕΞΙΟΥ', 'ΒΑΣΙΛΕΙΟΥ', 'ΓΕΩΡΓΙΟΥ', 'ΔΗΜΗΤΡΙΟΥ', 'ΕΥΑΓΓΕΛΟΥ', 'ΖΑΧΑΡΙΟΥ', 'ΗΛΙΑΔΗΣ', 'ΘΕΟΔΩΡΟΥ', 'ΙΩΑΝΝΟΥ', 'ΚΩΝΣΤΑΝΤΙΝΟΥ', 'ΛΑΜΠΡΟΥ', 'ΜΙΧΑΗΛΙΔΗΣ'];
  const fir = ['ΝΙΚΟΣ', 'ΜΑΡΙΑ', 'ΚΩΣΤΑΣ', 'ΕΛΕΝΗ', 'ΓΙΑΝΝΗΣ', 'ΔΗΜΗΤΡΑ', 'ΠΑΝΑΓΙΩΤΗΣ', 'ΣΟΦΙΑ', 'ΑΝΤΩΝΗΣ', 'ΚΑΤΕΡΙΝΑ', 'ΧΡΗΣΤΟΣ', 'ΑΓΓΕΛΙΚΗ'];
  ['ΔΟΚΙΜΗ-Β1', 'ΔΟΚΙΜΗ-Γ2'].forEach((name, k) => {
    const id = uid();
    S.sections.push({ id, name });
    for (let i = 0; i < 10; i++) S.students.push({ id: uid(), am: String(90000 + k * 100 + i), surname: sur[(i + k * 3) % 12], first: fir[(i * 5 + k) % 12], sectionId: id });
  });
}

/* ----- Ρυθμίσεις ----- */
function viewSettings() {
  $('#main').innerHTML = `
    <div class="card">
      <h2>Αντίγραφο ασφαλείας / μεταφορά</h2>
      <p class="small">Το αρχείο είναι κρυπτογραφημένο με τον κωδικό σας. Με αυτό μεταφέρετε τα δεδομένα από το κινητό στον υπολογιστή (ή αντίστροφα) και τα προστατεύετε αν χαθεί η συσκευή.</p>
      <p class="row"><button class="primary" id="exp">⬇ Εξαγωγή αντιγράφου</button>
         <button id="imp">⬆ Επαναφορά από αντίγραφο</button></p>
      <p class="muted small">Η επαναφορά <b>αντικαθιστά</b> τα δεδομένα αυτής της συσκευής.</p>
    </div>
    <div class="card">
      <h2>Συσκευή</h2>
      <p class="small">Τελευταία αποθήκευση: τώρα · Τμήματα: ${S.sections.length} · Μαθητές: ${S.students.length}</p>
      <p><button class="danger" id="wipe">Διαγραφή όλων των δεδομένων από τη συσκευή</button></p>
    </div>`;
  $('#exp').onclick = async () => {
    const text = await store.exportBackup(S);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = `vathmologio-${new Date().toISOString().slice(0, 10)}.tapp`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  $('#imp').onclick = () => restoreFlow(false);
  $('#wipe').onclick = async () => {
    if (prompt('Θα διαγραφούν οριστικά όλα τα δεδομένα από αυτή τη συσκευή. Γράψτε ΔΙΑΓΡΑΦΗ για επιβεβαίωση.') !== 'ΔΙΑΓΡΑΦΗ') return;
    await store.wipe(); S = null; view = 'sections'; render();
  };
}

function restoreFlow(fromSetup) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.tapp,application/json';
  inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    const pw = prompt('Κωδικός του αντιγράφου:');
    if (!pw) return;
    try {
      const data = await store.readBackup(await file.text(), pw);
      if (!fromSetup && !confirm('Να αντικατασταθούν τα δεδομένα αυτής της συσκευής;')) return;
      S = data;
      await store.create(pw, S);   // ο κωδικός της συσκευής γίνεται ίδιος με του αντιγράφου
      toast('Η επαναφορά ολοκληρώθηκε.');
      render();
    } catch (err) { toast(err.message, 'err'); }
  };
  inp.click();
}

/* ---------- εκκίνηση ---------- */
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
// κλείδωμα αν η εφαρμογή μείνει στο παρασκήνιο πάνω από 10 λεπτά
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (store.isOpen() && Date.now() - hiddenAt > 10 * 60 * 1000) { store.lock(); S = null; render(); }
});
render();
