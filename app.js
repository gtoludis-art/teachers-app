import { store } from './store.js';
import { $, $$, h, uid, upper, fullName, byName, today, fmtDate, dayName, periodOf, PERIODS, inWords, avg, fmt1, toast, download, pickFile } from './util.js';
import { parseStudentList, parseGradeTemplate, fillGradeTemplate, buildAbsencesXls } from './xls.js';
import { quizSection, stopCamera } from './quizui.js';
import { viewLeaves, stopScan } from './leavesui.js';
import { viewToday, settingsCard, bindSettingsCard, autoSync, connected, portalOf, portalLogin, sync as portalSync, pushRefresh } from './portal.js';
import { viewCoffee, cupsStop } from './coffee.js';
import { initCloud, schedule, syncNow, status as cloudStatus, cloudOn, enable as cloudEnable, disable as cloudDisable, joinOther, fetchRemote, adoptRemote, wrapsChanged, pending as cloudPending } from './cloud.js';

/* ================= δεδομένα ================= */
const EMPTY = () => ({
  v: 2, teacher: { name: '' }, settings: { school: '', endA: '01-20' },
  sections: [], students: [], courses: [], lessons: [], tests: [], grades: {},
  createdAt: new Date().toISOString(),
});
let S = null;                       // αποκρυπτογραφημένα δεδομένα — μόνο στη μνήμη
const UI = { view: 'roll', courseId: null, period: null, testId: null, lessonId: null, rollDate: null, rollHour: null, sub: null };

function migrate(d) {
  if (!d.v || d.v < 2) {             // v1: μαθητές με sectionId
    const by = new Map();
    for (const s of d.students || []) {
      const k = s.am;
      if (!by.has(k)) by.set(k, { am: s.am, surname: s.surname, first: s.first, secs: [] });
      by.get(k).secs.push(s.sectionId);
    }
    d = { ...EMPTY(), ...d, v: 2, students: [...by.values()] };
  }
  d.settings = { school: '', endA: '01-20', ...(d.settings || {}) };
  for (const k of ['sections', 'students', 'courses', 'lessons', 'tests']) d[k] ||= [];
  d.grades ||= {};
  d.leave ||= { profile: {}, requests: [], decisions: [], decSettings: {} };
  d.portal ||= { token: '', user: null, data: null, syncedAt: '', map: {} };
  return d;
}
const persist = async () => { await store.save(S); schedule(); };   // κάθε αποθήκευση → συγχρονισμός σε λίγα δευτερόλεπτα

const sec = id => S.sections.find(s => s.id === id);
const course = id => S.courses.find(c => c.id === id);
const studentsOfSecs = secs => S.students.filter(s => s.secs.some(x => secs.includes(x))).sort(byName);
const courseStudents = c => studentsOfSecs(c.secs);
const courseLabel = c => `${c.title} · ${c.secs.map(id => sec(id)?.name || '?').join(', ')}`;

// παρακολούθηση: ώρες που έγιναν (για τα τμήματα του μαθητή) και απουσίες, ανά τετράμηνο (ή όλο το έτος)
function attendance(c, st, period) {
  let held = 0, abs = 0;
  for (const l of S.lessons) {
    if (l.courseId !== c.id) continue;
    if (period && periodOf(l.date, S) !== period) continue;
    if (!(l.secs || c.secs).some(x => st.secs.includes(x))) continue;
    held++;
    if (l.absent.includes(st.am)) abs++;
  }
  return { held, abs, pct: held ? (held - abs) / held : null };
}
function testAvg(c, st, period) {
  const v = S.tests.filter(t => t.courseId === c.id && (!period || periodOf(t.date, S) === period))
    .map(t => t.marks[st.am]).filter(x => typeof x === 'number');
  return avg(v);
}

/* ================= είσοδος ================= */
function screenSetup() {
  $('#app').innerHTML = `
    <div class="card narrow">
      <h1 class="brand">Πύλη Εκπαιδευτικών<small>2ο ΕΠΑΛ Κομοτηνής</small></h1>
      <p>Τα στοιχεία των μαθητών σας μένουν <b>μόνο σε αυτή τη συσκευή</b>, κρυπτογραφημένα με τον κωδικό σας. Δεν στέλνονται πουθενά.</p>
      <form id="f">
        <label>Ονοματεπώνυμο εκπαιδευτικού <input name="name" required autocomplete="name"></label>
        <label>Σχολείο <input name="school" placeholder="π.χ. 2ο ΕΠΑΛ Κομοτηνής"></label>
        <label>Κωδικός (τουλάχιστον 8 χαρακτήρες) <input name="p1" type="password" minlength="8" required autocomplete="new-password"></label>
        <p class="muted small">Μπορείτε να βάλετε τον ίδιο κωδικό που έχετε στην Πύλη Εκπαιδευτικών, για να θυμάστε έναν.</p>
        <label>Ξανά ο κωδικός <input name="p2" type="password" minlength="8" required autocomplete="new-password"></label>
        <p class="muted small">Στο επόμενο βήμα θα πάρετε έναν <b>κωδικό ανάκτησης</b>, για την περίπτωση που ξεχάσετε τον κωδικό.</p>
        <button class="primary">Δημιουργία</button>
      </form>
      <p class="small"><b>Έχετε ήδη την εφαρμογή σε άλλη συσκευή;</b> <button class="link" id="fromPortal">Φέρτε τα δεδομένα σας μέσω της Πύλης</button></p>
      <p class="muted small">ή <button class="link" id="restore">επαναφορά από αρχείο αντιγράφου</button></p>
    </div>`;
  $('#fromPortal').onclick = screenFromPortal;
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (f.get('p1') !== f.get('p2')) return toast('Οι κωδικοί δεν ταιριάζουν.', 'err');
    S = EMPTY();
    S.teacher.name = String(f.get('name')).trim();
    S.settings.school = String(f.get('school')).trim();
    await store.create(String(f.get('p1')), S);
    UI.view = 'classes';
    screenRecovery(await store.recCreate(), true);
  };
  $('#restore').onclick = () => restoreFlow(true);
}

async function screenUnlock() {
  const bio = await store.bioEnrolled();
  $('#app').innerHTML = `
    <div class="card narrow">
      <h1 class="brand">Πύλη Εκπαιδευτικών<small>2ο ΕΠΑΛ Κομοτηνής</small></h1>
      ${bio ? '<p><button class="primary wide" id="bio">🔓 Άνοιγμα με Face ID / δακτυλικό</button></p><p class="muted small center">ή με τον κωδικό:</p>' : ''}
      <form id="f">
        <label>Κωδικός <input name="p" type="password" required ${bio ? '' : 'autofocus'} autocomplete="current-password"></label>
        <button class="${bio ? '' : 'primary'}">Άνοιγμα</button>
      </form>
      <p class="muted small center"><button class="link" id="forgot">Ξέχασα τον κωδικό</button></p>
    </div>`;
  $('#forgot').onclick = screenForgot;
  if (bio) $('#bio').onclick = async () => {
    try {
      S = migrate(await store.bioUnlock());
      opened();
    } catch (err) { toast(err.message, 'err'); }
  };
  $('#f').onsubmit = async e => {
    e.preventDefault();
    try {
      S = migrate(await store.unlock(String(new FormData(e.target).get('p'))));
      opened();
    } catch (err) { toast(err.message, 'err'); }
  };
}

// νέα συσκευή: σύνδεση στην Πύλη → κατέβασμα του κρυπτογραφημένου πακέτου → άνοιγμα με τον κωδικό της εφαρμογής
function screenFromPortal() {
  let P = null, remote = null;
  const step1 = () => {
    $('#app').innerHTML = `
      <div class="card narrow">
        <h1 class="brand">Πύλη Εκπαιδευτικών<small>2ο ΕΠΑΛ Κομοτηνής</small></h1>
        <h2>Δεδομένα από άλλη συσκευή</h2>
        <p class="small">Πρέπει στην άλλη συσκευή να είναι ενεργός ο <b>συγχρονισμός συσκευών</b> (Ρυθμίσεις). Συνδεθείτε με τα στοιχεία της Πύλης:</p>
        <form id="f">
          <label>Όνομα χρήστη <input name="u" required autocomplete="username" autocapitalize="none" spellcheck="false"></label>
          <label>Κωδικός Πύλης <input name="p" type="password" required autocomplete="current-password"></label>
          <button class="primary">Σύνδεση</button>
        </form>
        <p><button class="link" id="back">← Πίσω</button></p>
      </div>`;
    $('#back').onclick = () => render();
    $('#f').onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target), btn = $('button', e.target);
      btn.disabled = true;
      try {
        const r = await portalLogin(String(f.get('u')).trim(), String(f.get('p')),
          async () => (prompt('Ο 6ψήφιος κωδικός από την εφαρμογή επαλήθευσης:') || '').replace(/\s/g, ''));
        if (!r) { btn.disabled = false; return; }
        P = { token: r.token, user: r.user, data: null, syncedAt: '', map: {} };
        remote = await fetchRemote(P.token);
        if (!remote.data) { btn.disabled = false; return toast('Δεν βρέθηκαν δεδομένα στην Πύλη. Ενεργοποιήστε πρώτα τον συγχρονισμό στην άλλη συσκευή.', 'warn'); }
        step2();
      } catch (err) { toast(err.message, 'err'); btn.disabled = false; }
    };
  };
  const step2 = () => {
    $('#app').innerHTML = `
      <div class="card narrow">
        <h1 class="brand">Πύλη Εκπαιδευτικών<small>2ο ΕΠΑΛ Κομοτηνής</small></h1>
        <h2>Βρέθηκαν τα δεδομένα σας</h2>
        <p class="small">Τελευταία αλλαγή: ${remote.updated_at ? h(new Date(remote.updated_at.replace(' ', 'T')).toLocaleString('el-GR')) : '—'}${remote.device ? ' · ' + h(remote.device) : ''}</p>
        <form id="f">
          <label>Κωδικός της εφαρμογής (όπως στην άλλη συσκευή) ή κωδικός ανάκτησης <input name="p" type="password" required autocomplete="current-password"></label>
          <button class="primary">Άνοιγμα</button>
        </form>
        <p class="muted small">Ο κωδικός της εφαρμογής δεν είναι απαραίτητα ίδιος με της Πύλης· είναι αυτός που ορίσατε στην πρώτη συσκευή.</p>
      </div>`;
    $('#f').onsubmit = async e => {
      e.preventDefault();
      try {
        const via = await adoptRemote(remote, String(new FormData(e.target).get('p')), P);
        if (via === 'rec') await askNewPassword();
        toast('Τα δεδομένα ήρθαν. Ο συγχρονισμός είναι ενεργός.');
        opened();
      } catch (err) { toast(err.message, 'err'); }
    };
  };
  step1();
}

async function askNewPassword() {
  let p1;
  while (true) {
    p1 = prompt('Ανοίξατε με τον κωδικό ανάκτησης. Ορίστε νέο κωδικό (τουλάχιστον 8 χαρακτήρες):');
    if (p1 && p1.length >= 8 && prompt('Ξανά ο νέος κωδικός:') === p1) break;
    toast('Ο κωδικός πρέπει να έχει 8+ χαρακτήρες και να ταιριάζει.', 'warn');
  }
  await store.setPassword(p1);
  wrapsChanged();
}

// ξεκλείδωμα με τον κωδικό ανάκτησης και ορισμός νέου κωδικού
async function screenForgot() {
  const has = await store.recInfo();
  $('#app').innerHTML = `
    <div class="card narrow">
      <h1 class="brand">Πύλη Εκπαιδευτικών<small>2ο ΕΠΑΛ Κομοτηνής</small></h1>
      <h2>Ξέχασα τον κωδικό</h2>
      ${has ? `<form id="f">
        <label>Κωδικός ανάκτησης <input name="code" required autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" class="mono"></label>
        <label>Νέος κωδικός (τουλάχιστον 8 χαρακτήρες) <input name="p1" type="password" minlength="8" required autocomplete="new-password"></label>
        <label>Ξανά ο νέος <input name="p2" type="password" minlength="8" required autocomplete="new-password"></label>
        <button class="primary">Άνοιγμα και νέος κωδικός</button>
      </form>
      <p class="muted small">Ο κωδικός ανάκτησης συνεχίζει να ισχύει και μετά.</p>`
      : `<p>Σε αυτή τη συσκευή <b>δεν έχει δημιουργηθεί κωδικός ανάκτησης</b>. Αν έχετε αντίγραφο ασφαλείας (.tapp), μπορείτε να το επαναφέρετε με τον κωδικό ή τον κωδικό ανάκτησης που είχε όταν φτιάχτηκε· τα δεδομένα αυτής της συσκευής θα αντικατασταθούν.</p>
      <p><button id="restore">Επαναφορά από αντίγραφο</button></p>`}
      <p><button class="link" id="back">← Πίσω</button></p>
    </div>`;
  $('#back').onclick = () => render();
  if (!has) { $('#restore').onclick = () => restoreFlow(false); return; }
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (f.get('p1') !== f.get('p2')) return toast('Οι νέοι κωδικοί δεν ταιριάζουν.', 'err');
    try {
      S = migrate(await store.recUnlock(String(f.get('code'))));
      await store.setPassword(String(f.get('p1')));
      wrapsChanged();
      toast('Ο νέος κωδικός ορίστηκε.');
      opened();
    } catch (err) { toast(err.message, 'err'); }
  };
}

// εμφάνιση νέου κωδικού ανάκτησης: μία φορά, με εκτύπωση/αντιγραφή και υποχρεωτική επιβεβαίωση
function screenRecovery(code, first) {
  const who = S?.teacher?.name || '';
  $('#app').innerHTML = `
    <div class="card narrow">
      <h1 class="brand">Πύλη Εκπαιδευτικών<small>2ο ΕΠΑΛ Κομοτηνής</small></h1>
      <h2>Κωδικός ανάκτησης</h2>
      <p>Αν ξεχάσετε τον κωδικό σας, με αυτόν ανοίγετε ξανά τα δεδομένα σας και ορίζετε νέο κωδικό. Ισχύει και για τα αντίγραφα ασφαλείας που θα φτιάξετε από εδώ και πέρα.</p>
      <p class="reccode mono">${h(code)}</p>
      <p class="row"><button id="prn">🖨 Εκτύπωση</button><button id="cp">Αντιγραφή</button></p>
      <p class="warn">Φυλάξτε τον <b>εκτός κινητού</b> (τυπωμένο, σε χαρτί). Δεν θα ξαναεμφανιστεί και κανείς δεν μπορεί να τον ανακτήσει για εσάς — ούτε ο διαχειριστής.${first ? '' : ' Ο προηγούμενος κωδικός ανάκτησης δεν ισχύει πια.'}</p>
      <label class="inline"><input type="checkbox" id="ok"> Τον έγραψα ή τον τύπωσα και τον φύλαξα</label>
      <p><button class="primary" id="go" disabled>Συνέχεια</button></p>
    </div>
    <div id="print" aria-hidden="true"></div>`;
  $('#prn').onclick = () => {
    $('#print').innerHTML = `<div class="sheet recsheet"><h1>Πύλη Εκπαιδευτικών — Κωδικός ανάκτησης</h1>
      <p>${h(who)}${who ? ' · ' : ''}${fmtDate(today())}</p><p class="reccode mono">${h(code)}</p>
      <p>Με αυτόν τον κωδικό ανοίγετε τα δεδομένα σας στην εφαρμογή αν ξεχάσετε τον κωδικό σας («Ξέχασα τον κωδικό»). Φυλάξτε το χαρτί σε ασφαλές μέρος και μην το δείχνετε.</p></div>`;
    window.print();
  };
  $('#cp').onclick = async () => { try { await navigator.clipboard.writeText(code); toast('Αντιγράφηκε. Επικολλήστε τον κάπου ασφαλές.'); } catch { toast('Δεν έγινε αντιγραφή· γράψτε τον με το χέρι.', 'warn'); } };
  $('#ok').onchange = e => { $('#go').disabled = !e.target.checked; };
  $('#go').onclick = () => { if (first) render(); else { UI.view = 'settings'; render(); } };
}

/* ================= σκελετός ================= */
const TABS = { today: 'Σήμερα', coffee: '☕ Coffee corner', roll: 'Απουσίες', tests: 'Διαγωνίσματα', grades: 'Βαθμοί', classes: 'Τμήματα & μαθήματα', leaves: 'Άδειες', settings: 'Ρυθμίσεις' };

function render() {
  stopCamera(); stopScan();
  if (!store.isOpen() || !S) return store.exists().then(x => x ? screenUnlock() : screenSetup());
  $('#app').innerHTML = `
    <header class="top">
      <div class="brand"><b>Πύλη Εκπαιδευτικών</b><small>2ο ΕΠΑΛ Κομοτηνής</small></div><span class="muted small ell who">${h(S.teacher.name)}</span>
      <button id="cloud" class="ghost" hidden></button>
      <button id="lock" class="ghost" title="Κλείδωμα" aria-label="Κλείδωμα">🔒</button>
    </header>
    <nav class="tabs">${Object.entries(TABS).map(([k, l]) => `<button data-v="${k}" class="${k === UI.view ? 'on' : ''}">${l}</button>`).join('')}</nav>
    <main id="main"></main>
    <div id="print" aria-hidden="true"></div>`;
  $('#lock').onclick = lock;
  $('#cloud').onclick = () => syncNow();
  cloudBadge();
  $$('.tabs button').forEach(b => b.onclick = () => { if (UI.view === 'coffee' && b.dataset.v !== 'coffee') cupsStop(); UI.view = b.dataset.v; UI.cfTopic = null; UI.back = null; UI.sub = null; UI.testId = null; UI.lessonId = null; render(); });
  ({ today: () => viewToday({ S, persist, UI, openRoll, goSettings: () => { UI.view = 'settings'; render(); } }), coffee: () => viewCoffee({ S, persist, UI, goSettings: () => { UI.view = 'settings'; render(); } }), roll: viewRoll, tests: viewTests, grades: viewGrades, classes: viewClasses, leaves: () => viewLeaves({ S, persist }), settings: viewSettings })[UI.view]();
}

async function lock() {
  if (cloudOn(S) && cloudPending()) { try { await syncNow(); } catch { /* θα γίνει στο επόμενο άνοιγμα */ } }
  store.lock(); S = null; render();
}

// ένδειξη συγχρονισμού στην κεφαλίδα
function cloudBadge() {
  const b = $('#cloud'); if (!b) return;
  if (!cloudOn(S)) { b.hidden = true; return; }
  b.hidden = false;
  const st = cloudStatus.state;
  b.textContent = st === 'busy' ? '⟳' : st === 'error' ? '⚠' : '☁';
  b.title = st === 'error' ? cloudStatus.error : st === 'busy' ? 'Συγχρονισμός…' : cloudStatus.at ? 'Συγχρονίστηκε ' + new Date(cloudStatus.at).toLocaleTimeString('el-GR') : 'Συγχρονισμός συσκευών';
  b.setAttribute('aria-label', b.title);
}

initCloud({
  getS: () => S, setS: x => { S = x; }, save: () => store.save(S), migrate,
  onChange: dataChanged => {
    cloudBadge();
    if (UI.view === 'settings' && !dataChanged && $('#cloudBox')) fillCloudBox();
    if (!dataChanged) return;
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest('#main')) toast('Ήρθαν αλλαγές από την άλλη συσκευή σας.');
    else render();
  },
});

// μετά το ξεκλείδωμα: αρχική οθόνη και σιωπηλή ενημέρωση από την Πύλη
function opened() {
  schedule(300);
  store.recInfo().then(r => { if (!r && store.isOpen()) toast('Δεν έχετε κωδικό ανάκτησης — δημιουργήστε τον στις Ρυθμίσεις.', 'warn'); });
  UI.view = connected(S) || S.portal?.data ? 'today' : S.courses.length ? 'roll' : 'classes';
  render();
  const fromPush = location.hash === '#refresh';   // άνοιγμα από ειδοποίηση: φέρε αμέσως τα νέα στοιχεία
  if (fromPush) history.replaceState(null, '', location.pathname + location.search);
  (fromPush && connected(S) ? portalSync(S, persist).then(() => true).catch(() => false) : autoSync(S, persist))
    .then(ch => { if (ch && UI.view === 'today' && store.isOpen()) render(); });
  pushRefresh(S);
}
// ειδοποίηση πατήθηκε ενώ η εφαρμογή ήταν ανοιχτή
navigator.serviceWorker?.addEventListener('message', ev => {
  if (ev.data !== 'pyli-refresh' || !store.isOpen() || !S || !connected(S)) return;
  portalSync(S, persist).then(() => { UI.view = 'today'; render(); }).catch(() => {});
});
// από το «Σήμερα»: απουσίες της συγκεκριμένης ώρας
function openRoll(courseId, date, hour) {
  const ex = S.lessons.find(l => l.courseId === courseId && l.date === date && String(l.hour) === String(hour));
  Object.assign(UI, { view: 'roll', courseId, lessonId: ex?.id || null, rollDate: date, rollHour: String(hour), back: 'today', tmpSecs: null, tmpAbs: null, tmpRem: null });
  render(); window.scrollTo(0, 0);
}

// επιλογή μαθήματος (κοινή για απουσίες/διαγωνίσματα/βαθμούς)
function coursePicker() {
  if (!S.courses.length) {
    $('#main').innerHTML = `<div class="card"><p>Δεν έχετε ορίσει μαθήματα ακόμα.</p>
      <p><button class="primary" id="go">Τμήματα & μαθήματα →</button></p></div>`;
    $('#go').onclick = () => { UI.view = 'classes'; render(); };
    return null;
  }
  if (!course(UI.courseId)) UI.courseId = S.courses[0].id;
  return `<div class="chips" role="tablist">${S.courses.map(c => `
    <button class="chip ${c.id === UI.courseId ? 'on' : ''}" data-course="${c.id}" title="${h(courseLabel(c))}">
      ${h(c.title)} <span class="muted">${h(c.secs.map(id => sec(id)?.name).join(', '))}</span></button>`).join('')}</div>`;
}
function bindCoursePicker() {
  $$('[data-course]').forEach(b => b.onclick = () => { UI.courseId = b.dataset.course; UI.testId = null; UI.lessonId = null; UI.tmpSecs = null; UI.tmpAbs = null; UI.tmpRem = null; render(); });
}

/* ================= Απουσίες ================= */
function viewRoll() {
  const pick = coursePicker(); if (pick === null) return;
  const c = course(UI.courseId);
  const edit = UI.lessonId ? S.lessons.find(l => l.id === UI.lessonId) : null;
  const date = edit?.date || UI.rollDate || today();
  const hour = edit?.hour || UI.rollHour || '';
  const secsSel = edit?.secs || UI.tmpSecs || c.secs;
  const list = studentsOfSecs(secsSel);
  const absent = new Set(edit?.absent || UI.tmpAbs || []);
  const removed = new Set(edit?.removed || UI.tmpRem || []);   // ωριαία απομάκρυνση (μετρά και ως απουσία)
  const recent = S.lessons.filter(l => l.courseId === c.id).sort((a, b) => (b.date + b.hour).localeCompare(a.date + a.hour));

  $('#main').innerHTML = `${UI.back ? '<p><button class="link" id="rBack">← Σήμερα</button></p>' : ''}${pick}
    <div class="card">
      <h2>${edit ? 'Διόρθωση ώρας' : 'Νέα ώρα'}</h2>
      <div class="row">
        <label>Ημερομηνία <input type="date" id="rDate" value="${date}"></label>
        <label>Ώρα <select id="rHour">${['', 1, 2, 3, 4, 5, 6, 7].map(x => `<option ${String(x) === String(hour) ? 'selected' : ''} value="${x}">${x ? x + 'η' : '—'}</option>`).join('')}</select></label>
      </div>
      ${c.secs.length > 1 ? `<div class="row small">Τμήματα αυτής της ώρας: ${c.secs.map(id => `
        <label class="inline"><input type="checkbox" class="rSec" value="${id}" ${secsSel.includes(id) ? 'checked' : ''}> ${h(sec(id)?.name)}</label>`).join('')}</div>` : ''}
      <p class="muted small">Πατήστε όσους <b>λείπουν</b> (1 πάτημα = απών, 2 = ωριαία απομάκρυνση, 3 = παρών).</p>
      <ul class="roll">${list.map((s, i) => `
        <li><button class="st ${removed.has(s.am) ? 'abs rem' : absent.has(s.am) ? 'abs' : ''}" data-am="${s.am}" aria-pressed="${absent.has(s.am)}">
          <span class="n">${i + 1}</span><span class="nm">${h(fullName(s))}</span><span class="mk">${removed.has(s.am) ? 'Απομάκρυνση' : absent.has(s.am) ? 'Απών' : ''}</span></button></li>`).join('')}</ul>
      <p class="row"><button class="primary" id="rSave">Αποθήκευση ώρας</button>
        <span class="muted small" id="rCount"></span>
        ${edit ? '<button id="rCancel">Άκυρο</button><button class="danger" id="rDel">Διαγραφή ώρας</button>' : ''}</p>
    </div>
    <div class="card">
      <h2>Ώρες που καταγράψατε <span class="muted small">${recent.length}</span></h2>
      ${recent.length ? `<table class="grid"><thead><tr><th>Ημερομηνία</th><th>Ώρα</th><th>Απόντες</th><th></th></tr></thead><tbody>
        ${recent.slice(0, 40).map(l => `<tr><td>${dayName(l.date).slice(0, 3)} ${fmtDate(l.date)}</td><td>${l.hour ? l.hour + 'η' : '—'}</td>
          <td class="small">${l.absent.length ? l.absent.map(am => h(S.students.find(s => s.am === am)?.surname || am) + ((l.removed || []).includes(am) ? ' (απομ.)' : '')).join(', ') : '<span class="muted">κανείς</span>'}</td>
          <td><button class="link" data-edit="${l.id}">Διόρθωση</button></td></tr>`).join('')}
      </tbody></table>` : '<p class="muted">Καμία ακόμα.</p>'}
    </div>
    ${attendanceCard(c)}`;
  bindCoursePicker();
  if ($('#rBack')) $('#rBack').onclick = () => { UI.view = UI.back; UI.back = null; UI.lessonId = null; render(); };
  const count = () => { $('#rCount').textContent = `Απόντες: ${$$('.st.abs').length} / ${$$('.st').length}`; };
  count();
  $$('.st').forEach(b => b.onclick = () => {
    // κύκλος: παρών → απών → ωριαία απομάκρυνση → παρών
    const st = b.classList.contains('rem') ? 0 : b.classList.contains('abs') ? 2 : 1;
    b.classList.toggle('abs', st > 0); b.classList.toggle('rem', st === 2);
    b.setAttribute('aria-pressed', st > 0);
    $('.mk', b).textContent = ['', 'Απών', 'Απομάκρυνση'][st];
    count();
  });
  $('#rDate').onchange = e => { UI.rollDate = e.target.value; };
  $('#rHour').onchange = e => { UI.rollHour = e.target.value; };
  $$('.rSec').forEach(x => x.onchange = () => {
    const chosen = $$('.rSec').filter(i => i.checked).map(i => i.value);
    if (!chosen.length) { x.checked = true; return; }
    // ξαναζωγραφίζουμε τη λίστα με τα επιλεγμένα τμήματα, κρατώντας όσους σημειώθηκαν απόντες
    const keepAbs = $$('.st.abs').map(b => b.dataset.am), keepRem = $$('.st.rem').map(b => b.dataset.am);
    if (edit) { edit.secs = chosen; edit.absent = keepAbs; edit.removed = keepRem; } else { UI.tmpSecs = chosen; UI.tmpAbs = keepAbs; UI.tmpRem = keepRem; }
    render();
  });
  $('#rSave').onclick = async () => {
    const d = $('#rDate').value, hr = $('#rHour').value;
    if (!d) return toast('Διαλέξτε ημερομηνία.', 'err');
    const abs = $$('.st.abs').map(b => b.dataset.am), rem = $$('.st.rem').map(b => b.dataset.am);
    const secs = $$('.rSec').length ? $$('.rSec').filter(i => i.checked).map(i => i.value) : c.secs;
    const clash = S.lessons.find(l => l.courseId === c.id && l.date === d && hr && String(l.hour) === String(hr) && l.id !== edit?.id);
    if (clash && !confirm(`Υπάρχει ήδη καταγραφή για ${fmtDate(d)}, ${hr}η ώρα. Να αποθηκευτεί κι αυτή;`)) return;
    if (edit) Object.assign(edit, { date: d, hour: hr ? Number(hr) : null, absent: abs, removed: rem, secs });
    else S.lessons.push({ id: uid(), courseId: c.id, date: d, hour: hr ? Number(hr) : null, absent: abs, removed: rem, secs });
    UI.lessonId = null; UI.rollHour = hr ? String(Math.min(7, Number(hr) + 1)) : ''; UI.rollDate = d; UI.tmpSecs = null; UI.tmpAbs = null; UI.tmpRem = null;
    if (UI.back) { UI.view = UI.back; UI.back = null; }
    await persist(); toast(`Αποθηκεύτηκε · απόντες: ${abs.length}`); render();
  };
  $$('[data-edit]').forEach(b => b.onclick = () => { UI.lessonId = b.dataset.edit; render(); window.scrollTo(0, 0); });
  if (edit) {
    $('#rCancel').onclick = () => { UI.lessonId = null; if (UI.back) { UI.view = UI.back; UI.back = null; } render(); };
    $('#rDel').onclick = async () => {
      if (!confirm('Διαγραφή αυτής της ώρας;')) return;
      S.lessons = S.lessons.filter(l => l.id !== edit.id); UI.lessonId = null; await persist(); render();
    };
  }
}

function attendanceCard(c) {
  const p = periodOf(today(), S);
  const rows = courseStudents(c).map(s => ({ s, ...attendance(c, s, p) }));
  if (!rows.some(r => r.held)) return '';
  return `<div class="card"><h2>Παρακολούθηση · ${PERIODS[p]}</h2>
    <table class="grid"><thead><tr><th>Μαθητής</th><th class="num">Απουσίες</th><th class="num">Παρακολούθηση</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${h(fullName(r.s))}</td><td class="num">${r.abs} / ${r.held}</td>
      <td class="num ${r.pct != null && r.pct < 0.75 ? 'bad' : ''}">${r.pct == null ? '—' : Math.round(r.pct * 100) + '%'}</td></tr>`).join('')}
    </tbody></table></div>`;
}

/* ================= Διαγωνίσματα ================= */
function viewTests() {
  const pick = coursePicker(); if (pick === null) return;
  const c = course(UI.courseId);
  const t = UI.testId && S.tests.find(x => x.id === UI.testId && x.courseId === c.id);
  if (t) return viewTest(c, t, pick);
  const tests = S.tests.filter(x => x.courseId === c.id).sort((a, b) => b.date.localeCompare(a.date));
  $('#main').innerHTML = `${pick}
    <div class="card">
      <h2>Διαγωνίσματα</h2>
      ${tests.length ? `<table class="grid"><thead><tr><th>Ημερομηνία</th><th>Τίτλος</th><th class="num">ΜΟ</th><th class="num">Απόντες</th></tr></thead><tbody>
        ${tests.map(x => { const v = Object.values(x.marks); const nums = v.filter(m => typeof m === 'number');
          return `<tr><td>${fmtDate(x.date)}</td><td><button class="link" data-test="${x.id}">${h(x.title || 'Διαγώνισμα')}</button></td>
          <td class="num">${fmt1(avg(nums))}</td><td class="num">${v.filter(m => m === 'A').length || ''}</td></tr>`; }).join('')}
      </tbody></table>` : '<p class="muted">Κανένα ακόμα.</p>'}
      <form id="nt" class="row">
        <label>Ημερομηνία <input type="date" name="date" value="${today()}" required></label>
        <label class="grow">Τίτλος <input name="title" placeholder="π.χ. Κεφ. 3 — Ισολογισμός"></label>
        <button class="primary">Νέο διαγώνισμα</button>
      </form>
    </div>`;
  bindCoursePicker();
  $$('[data-test]').forEach(b => b.onclick = () => { UI.testId = b.dataset.test; render(); });
  $('#nt').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const x = { id: uid(), courseId: c.id, date: String(f.get('date')), title: String(f.get('title')).trim(), marks: {} };
    S.tests.push(x); UI.testId = x.id; await persist(); render();
  };
}

function viewTest(c, t, pick) {
  const list = courseStudents(c);
  const val = m => m === 'A' ? 'Α' : (m ?? '');
  $('#main').innerHTML = `${pick}
    <div class="card">
      <p><button class="link" id="back">← Διαγωνίσματα</button></p>
      <form id="meta" class="row">
        <label>Ημερομηνία <input type="date" name="date" value="${t.date}"></label>
        <label class="grow">Τίτλος <input name="title" value="${h(t.title)}"></label>
      </form>
      <p class="muted small">Βαθμός 0–20 (επιτρέπεται δεκαδικός, π.χ. 15,5) ή <b>Α</b> για απών. Αποθηκεύεται αυτόματα.${t.quiz ? ' Οι βαθμοί από σαρωμένα φύλλα μπαίνουν εδώ μόνοι τους (σε κλίμακα 20).' : ''}</p>
      <table class="grid marks"><thead><tr><th>#</th><th>Μαθητής</th><th class="num">Βαθμός</th></tr></thead><tbody>
        ${list.map((s, i) => `<tr><td>${i + 1}</td><td>${h(fullName(s))}</td>
          <td class="num"><input class="mark" data-am="${s.am}" value="${h(String(val(t.marks[s.am])).replace('.', ','))}" inputmode="decimal" autocomplete="off" aria-label="Βαθμός ${h(fullName(s))}"></td></tr>`).join('')}
      </tbody></table>
      <p id="tSum" class="small"></p>
      <p class="danger-zone"><button class="danger" id="del">Διαγραφή διαγωνίσματος</button></p>
    </div>
    <div id="qz"></div>`;
  bindCoursePicker();
  const sum = () => {
    const v = Object.values(t.marks), nums = v.filter(m => typeof m === 'number');
    const absent = list.filter(s => t.marks[s.am] === 'A').map(s => s.surname);
    $('#tSum').innerHTML = `Βαθμολογήθηκαν: ${nums.length} · ΜΟ: <b>${fmt1(avg(nums))}</b>` +
      (absent.length ? ` · <span class="warnc">Απόντες (επαναληπτικό): ${h(absent.join(', '))}</span>` : '');
  };
  sum();
  quizSection({ S, t, c, list, secName: c.secs.map(id => sec(id)?.name).join(', '), persist, rerender: render,
    onMarks: () => { $$('.mark').forEach(inp => { const m = t.marks[inp.dataset.am]; inp.value = m == null ? '' : (m === 'A' ? 'Α' : String(m).replace('.', ',')); }); sum(); } });
  $('#back').onclick = () => { UI.testId = null; render(); };
  $('#meta').onchange = async e => { t[e.target.name] = e.target.value.trim(); await persist(); };
  $$('.mark').forEach(inp => {
    inp.onchange = async () => {
      const raw = inp.value.trim().replace(',', '.');
      if (raw === '') delete t.marks[inp.dataset.am];
      else if (/^[αaΑA]$/i.test(raw)) { t.marks[inp.dataset.am] = 'A'; inp.value = 'Α'; }
      else {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0 || n > 20) { inp.classList.add('err'); return toast('Βαθμός 0–20 ή Α για απών.', 'err'); }
        t.marks[inp.dataset.am] = Math.round(n * 10) / 10;
      }
      inp.classList.remove('err'); await persist(); sum();
    };
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const all = $$('.mark'); all[all.indexOf(inp) + 1]?.focus(); } };
  });
  $('#del').onclick = async () => {
    if (!confirm('Διαγραφή του διαγωνίσματος και των βαθμών του;')) return;
    S.tests = S.tests.filter(x => x.id !== t.id);
    for (const [id, s] of Object.entries(S.qzSheets || {})) if (s.t === t.id) delete S.qzSheets[id];
    UI.testId = null; await persist(); render();
  };
}

/* ================= Βαθμοί τετραμήνου ================= */
function viewGrades() {
  const pick = coursePicker(); if (pick === null) return;
  const c = course(UI.courseId);
  const p = UI.period || periodOf(today(), S);
  const G = ((S.grades[c.id] ||= {})[p] ||= {});
  const list = courseStudents(c);
  $('#main').innerHTML = `${pick}
    <div class="card">
      <div class="row between">
        <div class="seg">${Object.entries(PERIODS).map(([k, l]) => `<button data-p="${k}" class="${k === p ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="row"><button id="prn">🖨 Κατάσταση βαθμολογίας</button><button class="primary" id="exp">⬇ Αρχείο για myschool</button></div>
      </div>
      <p class="muted small">Προφορικός βαθμός, ακέραιος 0–20. Δίπλα φαίνονται για βοήθεια η παρακολούθηση και ο μέσος όρος των διαγωνισμάτων του τετραμήνου.</p>
      <table class="grid marks"><thead><tr><th>#</th><th>Μαθητής</th><th class="num">Παρακ.</th><th class="num">ΜΟ διαγ.</th><th class="num">Βαθμός</th><th class="hide-s">Ολογράφως</th></tr></thead><tbody>
        ${list.map((s, i) => { const a = attendance(c, s, p);
          return `<tr><td>${i + 1}</td><td>${h(fullName(s))}</td>
          <td class="num ${a.pct != null && a.pct < 0.75 ? 'bad' : ''}">${a.pct == null ? '—' : Math.round(a.pct * 100) + '%'}</td>
          <td class="num">${fmt1(testAvg(c, s, p))}</td>
          <td class="num"><input class="mark" data-am="${s.am}" value="${G[s.am] ?? ''}" inputmode="numeric" autocomplete="off" aria-label="Βαθμός ${h(fullName(s))}"></td>
          <td class="hide-s small words">${inWords(G[s.am])}</td></tr>`; }).join('')}
      </tbody></table>
      <p id="gSum" class="small"></p>
    </div>`;
  bindCoursePicker();
  const sum = () => {
    const done = list.filter(s => Number.isInteger(G[s.am])).length;
    $('#gSum').innerHTML = done === list.length ? `<span class="okc">✓ Συμπληρώθηκαν όλοι (${done})</span>` : `Συμπληρώθηκαν ${done} από ${list.length}`;
  };
  sum();
  $$('[data-p]').forEach(b => b.onclick = () => { UI.period = b.dataset.p; render(); });
  $$('.mark').forEach(inp => {
    inp.onchange = async () => {
      const raw = inp.value.trim();
      if (raw === '') delete G[inp.dataset.am];
      else if (!/^\d{1,2}$/.test(raw) || Number(raw) > 20) { inp.classList.add('err'); return toast('Ακέραιος βαθμός 0–20.', 'err'); }
      else G[inp.dataset.am] = Number(raw);
      inp.classList.remove('err');
      inp.closest('tr').querySelector('.words').textContent = inWords(G[inp.dataset.am]);
      await persist(); sum();
    };
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const all = $$('.mark'); all[all.indexOf(inp) + 1]?.focus(); } };
  });
  $('#prn').onclick = () => printStatement(c, p, G, list);
  $('#exp').onclick = () => { UI.sub = { kind: 'export', courseId: c.id, period: p }; exportFlow(); };
}

function printStatement(c, p, G, list) {
  const y = (() => { const [yy, m] = today().split('-').map(Number); const s = m >= 9 ? yy : yy - 1; return `${s}-${s + 1}`; })();
  $('#print').innerHTML = `
    <div class="sheet">
      <div class="ph"><div>${h(S.settings.school || '')}</div><div>Σχολικό έτος ${y}</div></div>
      <h1>Κατάσταση βαθμολογίας</h1>
      <table class="meta"><tr><td>Μάθημα:</td><td><b>${h(c.title)}</b></td></tr>
        <tr><td>Τμήμα:</td><td><b>${h(c.secs.map(id => sec(id)?.name).join(', '))}</b></td></tr>
        <tr><td>Περίοδος:</td><td><b>${PERIODS[p]}</b> (προφορικός βαθμός)</td></tr>
        <tr><td>Εκπαιδευτικός:</td><td><b>${h(S.teacher.name)}</b></td></tr></table>
      <table class="pt"><thead><tr><th>Α/Α</th><th>Α.Μ.</th><th>Επώνυμο</th><th>Όνομα</th><th>Βαθμός</th><th>Ολογράφως</th></tr></thead><tbody>
        ${list.map((s, i) => `<tr><td>${i + 1}</td><td>${h(s.am)}</td><td>${h(s.surname)}</td><td>${h(s.first)}</td>
          <td class="c">${G[s.am] ?? ''}</td><td>${inWords(G[s.am])}</td></tr>`).join('')}
      </tbody></table>
      <div class="sign"><div>${fmtDate(today())}</div><div>Ο/Η Εκπαιδευτικός</div><div class="line"></div><div>${h(S.teacher.name)}</div></div>
    </div>`;
  window.print();
}

/* ----- εξαγωγή βαθμών στο πρότυπο 187 του myschool ----- */
async function exportFlow() {
  const { courseId, period } = UI.sub;
  const c = course(courseId);
  const G = S.grades[c.id]?.[period] || {};
  const n = Object.keys(G).length;
  if (!n) return toast('Δεν έχετε περάσει βαθμούς σε αυτό το τετράμηνο.', 'err');
  toast('Διαλέξτε το πρότυπο βαθμολογίας της τάξης (187.xls από το myschool).');
  const file = await pickFile('.xls,.xlsx');
  if (!file) return;
  let tpl;
  try { tpl = await parseGradeTemplate(file); } catch (e) { return toast(e.message, 'err'); }
  const inFile = Object.keys(G).filter(am => tpl.ams.has(am)).length;
  const remembered = tpl.cols.find(x => x.title === c.col);
  $('#main').innerHTML = `
    <div class="card">
      <h2>Αρχείο για myschool · ${h(c.title)} · ${PERIODS[period]}</h2>
      <p class="small">Πρότυπο: <b>${h(file.name)}</b> · τάξη ${h(tpl.tax || '?')} · ${tpl.ams.size} μαθητές. Από τους ${n} βαθμούς σας, <b>${inFile}</b> αντιστοιχούν σε μαθητές του αρχείου.</p>
      ${inFile < n ? `<p class="warnc small">${n - inFile} μαθητές σας δεν υπάρχουν σε αυτό το αρχείο (ίσως είναι άλλης τάξης). Δεν θα γραφτούν.</p>` : ''}
      <label>Στήλη του μαθήματος στο πρότυπο
        <select id="col"><option value="">— διαλέξτε —</option>${tpl.cols.map(x => `<option value="${x.c}" ${remembered && remembered.c === x.c ? 'selected' : ''}>${h(x.title)}</option>`).join('')}</select></label>
      <p class="row"><button class="primary" id="go">⬇ Δημιουργία αρχείου</button><button id="cancel">Άκυρο</button></p>
    </div>`;
  $('#cancel').onclick = () => { UI.sub = null; render(); };
  $('#go').onclick = async () => {
    const ci = Number($('#col').value);
    if (!$('#col').value) return toast('Διαλέξτε στήλη.', 'err');
    const title = tpl.cols.find(x => x.c === ci).title;
    if (!confirm(`Οι βαθμοί θα γραφτούν στη στήλη:\n«${title}»\n\nΣωστά;`)) return;
    const { blob, filled } = await fillGradeTemplate(file, ci, G);
    c.col = title; await persist();
    download(file.name.replace(/\.xlsx?$/i, '') + `_${c.title.replace(/[^\p{L}\p{N}]+/gu, '_')}_${period === 'A' ? 'A' : 'B'}.xls`, blob);
    toast(`Γράφτηκαν ${filled} βαθμοί.`);
    UI.sub = null; render();
  };
}

/* ================= Τμήματα & μαθήματα ================= */
function viewClasses() {
  if (UI.sub?.kind === 'import') return viewImport();
  if (UI.sub?.kind === 'section') return viewSection(UI.sub.id);
  const count = id => S.students.filter(s => s.secs.includes(id)).length;
  $('#main').innerHTML = `
    <div class="card">
      <h2>1. Τα τμήματά μου</h2>
      ${S.sections.length ? `<ul class="list">${S.sections.map(s => `
        <li><button class="link" data-sec="${s.id}">${h(s.name)}</button><span class="muted small">${count(s.id)} μαθητές</span></li>`).join('')}</ul>` : ''}
      <p class="row"><button class="primary" id="imp">⬆ Εισαγωγή από myschool</button><button id="demo">Δοκιμαστικά δεδομένα</button></p>
      <p class="muted small">Από το myschool: «Γενικά στοιχεία μαθητών» ανά τάξη (rptList.xls). Θα διαλέξετε <b>μόνο τα τμήματά σας</b> — οι υπόλοιποι μαθητές δεν αποθηκεύονται.</p>
    </div>
    <div class="card">
      <h2>2. Τα μαθήματά μου</h2>
      ${S.courses.length ? `<ul class="list">${S.courses.map(c => `
        <li><span>${h(c.title)} <span class="muted small">· ${h(c.secs.map(id => sec(id)?.name).join(', '))} · ${courseStudents(c).length} μαθητές</span></span>
          <button class="x" data-delc="${c.id}" title="Διαγραφή μαθήματος" aria-label="Διαγραφή μαθήματος">×</button></li>`).join('')}</ul>` : '<p class="muted">Ορίστε κάθε μάθημα που διδάσκετε και σε ποιο τμήμα.</p>'}
      ${S.sections.length ? `<form id="nc">
        <label>Μάθημα <input name="title" required placeholder="π.χ. Αρχές Λογιστικής (Θ)"></label>
        <div class="small">Τμήμα/τμήματα: ${S.sections.map(s => `<label class="inline"><input type="checkbox" name="secs" value="${s.id}"> ${h(s.name)}</label>`).join('')}</div>
        <button class="primary">Προσθήκη μαθήματος</button>
      </form>` : '<p class="muted small">Πρώτα προσθέστε τμήματα.</p>'}
    </div>`;
  $$('[data-sec]').forEach(b => b.onclick = () => { UI.sub = { kind: 'section', id: b.dataset.sec }; render(); });
  $('#imp').onclick = async () => {
    const file = await pickFile('.xls,.xlsx'); if (!file) return;
    try { UI.sub = { kind: 'import', data: await parseStudentList(file), name: file.name }; render(); }
    catch (e) { toast(e.message, 'err'); }
  };
  $('#demo').onclick = async () => {
    if (S.sections.length && !confirm('Θα προστεθούν δοκιμαστικά τμήματα με ψεύτικους μαθητές. Συνέχεια;')) return;
    loadDemo(); await persist(); render();
  };
  const nc = $('#nc');
  if (nc) nc.onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(nc);
    const secs = f.getAll('secs').map(String);
    if (!secs.length) return toast('Διαλέξτε τουλάχιστον ένα τμήμα.', 'err');
    S.courses.push({ id: uid(), title: String(f.get('title')).trim(), secs, col: null });
    await persist(); render();
  };
  $$('[data-delc]').forEach(b => b.onclick = async () => {
    const c = course(b.dataset.delc);
    const used = S.lessons.some(l => l.courseId === c.id) || S.tests.some(t => t.courseId === c.id) || Object.keys(S.grades[c.id] || {}).length;
    if (!confirm(`Διαγραφή του μαθήματος «${c.title}»${used ? ' μαζί με τις απουσίες, τα διαγωνίσματα και τους βαθμούς του' : ''};`)) return;
    S.courses = S.courses.filter(x => x.id !== c.id);
    S.lessons = S.lessons.filter(l => l.courseId !== c.id);
    S.tests = S.tests.filter(t => t.courseId !== c.id);
    delete S.grades[c.id];
    await persist(); render();
  });
}

function viewImport() {
  const { data, name } = UI.sub;
  const have = new Set(S.sections.map(s => s.name));
  $('#main').innerHTML = `
    <div class="card">
      <h2>Εισαγωγή από ${h(name)}</h2>
      <p class="small">Τσεκάρετε <b>μόνο τα τμήματα που διδάσκετε</b>. Οι μαθητές των άλλων τμημάτων δεν αποθηκεύονται.</p>
      <ul class="list">${data.map((s, i) => `<li><label class="inline"><input type="checkbox" class="pick" value="${i}"> <b>${h(s.name)}</b></label>
        <span class="muted small">${s.students.length} μαθητές${have.has(s.name) ? ' · υπάρχει ήδη — θα ενημερωθεί' : ''}</span></li>`).join('')}</ul>
      <p class="row"><button class="primary" id="ok">Εισαγωγή επιλεγμένων</button><button id="cancel">Άκυρο</button></p>
    </div>`;
  $('#cancel').onclick = () => { UI.sub = null; render(); };
  $('#ok').onclick = async () => {
    const picks = $$('.pick').filter(x => x.checked).map(x => data[Number(x.value)]);
    if (!picks.length) return toast('Δεν διαλέξατε τμήμα.', 'err');
    let added = 0;
    for (const p of picks) {
      let s = S.sections.find(x => x.name === p.name);
      if (!s) { s = { id: uid(), name: p.name, tax: p.tax }; S.sections.push(s); }
      // ενημέρωση: όποιος δεν είναι πια στη λίστα του τμήματος βγαίνει από αυτό
      const ams = new Set(p.students.map(x => x.am));
      for (const st of S.students) if (st.secs.includes(s.id) && !ams.has(st.am)) st.secs = st.secs.filter(x => x !== s.id);
      for (const x of p.students) {
        let st = S.students.find(y => y.am === x.am);
        if (!st) { st = { am: x.am, surname: x.surname, first: x.first, secs: [] }; S.students.push(st); added++; }
        else { st.surname = x.surname; st.first = x.first; }
        if (!st.secs.includes(s.id)) st.secs.push(s.id);
      }
    }
    S.students = S.students.filter(st => st.secs.length);
    UI.sub = null; await persist();
    toast(`Εισήχθησαν ${picks.length} τμήματα (${added} νέοι μαθητές).`); render();
  };
}

function viewSection(id) {
  const s = sec(id);
  if (!s) { UI.sub = null; return render(); }
  const list = studentsOfSecs([id]);
  $('#main').innerHTML = `
    <div class="card">
      <p><button class="link" id="back">← Τμήματα & μαθήματα</button></p>
      <h2>${h(s.name)} <span class="muted small">${list.length} μαθητές</span></h2>
      ${list.length ? `<table class="grid"><thead><tr><th>#</th><th>Α.Μ.</th><th>Ονοματεπώνυμο</th><th></th></tr></thead><tbody>
        ${list.map((x, i) => `<tr><td>${i + 1}</td><td>${h(x.am)}</td><td>${h(fullName(x))}</td>
          <td><button class="x" data-del="${x.am}" title="Αφαίρεση" aria-label="Αφαίρεση">×</button></td></tr>`).join('')}
      </tbody></table>` : ''}
      <details>
        <summary>Προσθήκη μαθητών με επικόλληση</summary>
        <p class="small muted">Μία γραμμή ανά μαθητή: <code>Α.Μ. ; Επώνυμο ; Όνομα</code> (διαχωριστικό ; , ή Tab).</p>
        <textarea id="paste" rows="5"></textarea>
        <button class="primary" id="addSt">Προσθήκη</button>
      </details>
      <p class="danger-zone"><button class="danger" id="delSec">Διαγραφή τμήματος</button></p>
    </div>`;
  $('#back').onclick = () => { UI.sub = null; render(); };
  $$('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('Αφαίρεση του μαθητή από το τμήμα;')) return;
    const st = S.students.find(x => x.am === b.dataset.del);
    st.secs = st.secs.filter(x => x !== id);
    S.students = S.students.filter(x => x.secs.length);
    await persist(); render();
  });
  $('#addSt').onclick = async () => {
    let added = 0, skipped = 0;
    for (const raw of $('#paste').value.split(/\r?\n/)) {
      const p = raw.split(/\t|;|,/).map(x => x.trim()).filter(Boolean);
      if (!p.length) continue;
      if (p.length < 3 || !/^\d{1,10}$/.test(p[0])) { skipped++; continue; }
      let st = S.students.find(x => x.am === p[0]);
      if (!st) { st = { am: p[0], surname: upper(p[1]), first: upper(p[2]), secs: [] }; S.students.push(st); }
      if (st.secs.includes(id)) { skipped++; continue; }
      st.secs.push(id); added++;
    }
    await persist(); render();
    toast(`Προστέθηκαν ${added}` + (skipped ? ` · ${skipped} γραμμές αγνοήθηκαν` : ''), skipped ? 'warn' : 'ok');
  };
  $('#delSec').onclick = async () => {
    const used = S.courses.filter(c => c.secs.includes(id));
    if (!confirm(`Διαγραφή του τμήματος ${s.name}${used.length ? ` (χρησιμοποιείται στα μαθήματα: ${used.map(c => c.title).join(', ')})` : ''};`)) return;
    S.sections = S.sections.filter(x => x.id !== id);
    for (const st of S.students) st.secs = st.secs.filter(x => x !== id);
    S.students = S.students.filter(x => x.secs.length);
    for (const c of used) c.secs = c.secs.filter(x => x !== id);
    S.courses = S.courses.filter(c => c.secs.length);
    UI.sub = null; await persist(); render();
  };
}

function loadDemo() {
  const sur = ['ΑΛΕΞΙΟΥ', 'ΒΑΣΙΛΕΙΟΥ', 'ΓΕΩΡΓΙΟΥ', 'ΔΗΜΗΤΡΙΟΥ', 'ΕΥΑΓΓΕΛΟΥ', 'ΖΑΧΑΡΙΟΥ', 'ΗΛΙΑΔΗΣ', 'ΘΕΟΔΩΡΟΥ', 'ΙΩΑΝΝΟΥ', 'ΚΩΝΣΤΑΝΤΙΝΟΥ', 'ΛΑΜΠΡΟΥ', 'ΜΙΧΑΗΛΙΔΗΣ'];
  const fir = ['ΝΙΚΟΣ', 'ΜΑΡΙΑ', 'ΚΩΣΤΑΣ', 'ΕΛΕΝΗ', 'ΓΙΑΝΝΗΣ', 'ΔΗΜΗΤΡΑ', 'ΠΑΝΑΓΙΩΤΗΣ', 'ΣΟΦΙΑ', 'ΑΝΤΩΝΗΣ', 'ΚΑΤΕΡΙΝΑ', 'ΧΡΗΣΤΟΣ', 'ΑΓΓΕΛΙΚΗ'];
  ['ΔΟΚΙΜΗ-Β3', 'ΔΟΚΙΜΗ-ΓΟΔ'].forEach((name, k) => {
    const id = uid();
    S.sections.push({ id, name, tax: k ? 'Γ' : 'Β' });
    for (let i = 0; i < 10; i++) S.students.push({ am: String(90000 + k * 100 + i), surname: sur[(i + k * 3) % 12], first: fir[(i * 5 + k) % 12], secs: [id] });
    S.courses.push({ id: uid(), title: k ? 'Αρχές Οικονομικής Θεωρίας' : 'Αρχές Λογιστικής (Θ)', secs: [id], col: null });
  });
}

/* ================= Ρυθμίσεις ================= */
function viewSettings() {
  const [mm, dd] = S.settings.endA.split('-');
  $('#main').innerHTML = `${settingsCard(S)}
    <div class="card">
      <h2>Στοιχεία</h2>
      <form id="st">
        <label>Ονοματεπώνυμο εκπαιδευτικού <input name="name" value="${h(S.teacher.name)}" required></label>
        <label>Σχολείο <input name="school" value="${h(S.settings.school)}"></label>
        <label>Τέλος Α΄ τετραμήνου (ημέρα/μήνας) <input name="endA" value="${dd}/${mm}" pattern="\\d{1,2}/\\d{1,2}" placeholder="20/1"></label>
        <label class="inline"><input type="checkbox" name="director" ${S.settings.director ? 'checked' : ''}> Λειτουργία Διεύθυνσης (έκδοση αποφάσεων αδειών)</label>
        <button class="primary">Αποθήκευση</button>
      </form>
    </div>
    <div class="card">
      <h2>Απουσίες για myschool</h2>
      <p class="small">Αρχείο για τη «Μαζική εισαγωγή απουσιών από Excel»: μία γραμμή ανά μαθητή και ημέρα, με τις ώρες απουσίας από <b>όλα</b> τα μαθήματά σας (Σύνολο απουσιών), ως αδικαιολόγητες· οι ωριαίες απομακρύνσεις σε χωριστή γραμμή με Αιτία = 1. Τις δικαιολογήσεις τις κάνει ο υπεύθυνος τμήματος στο myschool. Στο myschool αφήστε τις προτεινόμενες στήλες (ΑΜ = 2, Σύνολο = 6, … Ημ/νία = 10, από τη γραμμή 2).</p>
      <form id="ax" class="row">
        <label>Από <input type="date" name="from" value="${today()}" required></label>
        <label>Έως <input type="date" name="to" value="${today()}" required></label>
        <button class="primary">⬇ Αρχείο απουσιών</button>
      </form>
    </div>
    <div class="card">
      <h2>Face ID / δακτυλικό</h2>
      <div id="bioBox" class="small muted">…</div>
    </div>
    <div class="card">
      <h2>Συγχρονισμός συσκευών</h2>
      <div id="cloudBox" class="small">…</div>
    </div>
    <div class="card">
      <h2>Κωδικός ανάκτησης</h2>
      <div id="recBox" class="small">…</div>
    </div>
    <div class="card">
      <h2>Αλλαγή κωδικού</h2>
      <p class="muted small">Π.χ. αν αλλάξατε κωδικό στην Πύλη και θέλετε να είναι ίδιος. Ο κωδικός ανάκτησης και το Face ID/δακτυλικό συνεχίζουν να ισχύουν. Τα παλιά αντίγραφα ασφαλείας ανοίγουν με τον κωδικό που είχαν όταν φτιάχτηκαν.</p>
      <form id="pw">
        <label>Τρέχων κωδικός <input name="old" type="password" required autocomplete="current-password"></label>
        <label>Νέος κωδικός (τουλάχιστον 8 χαρακτήρες) <input name="p1" type="password" minlength="8" required autocomplete="new-password"></label>
        <label>Ξανά ο νέος <input name="p2" type="password" minlength="8" required autocomplete="new-password"></label>
        <button class="primary">Αλλαγή κωδικού</button>
      </form>
    </div>
    <div class="card">
      <h2>Για τον καταχωρητή</h2>
      <p class="small">Ο καταχωρητής ενώνει τα αρχεία βαθμολογίας όλων των καθηγητών μιας τάξης σε ένα, για το myschool: <a href="merge.html">Συγχώνευση βαθμολογιών →</a></p>
    </div>
    <div class="card">
      <h2>Αντίγραφο ασφαλείας / μεταφορά</h2>
      <p class="small">Το αρχείο είναι κρυπτογραφημένο με τον κωδικό σας. Με αυτό μεταφέρετε τα δεδομένα από το κινητό στον υπολογιστή (ή αντίστροφα) και τα προστατεύετε αν χαθεί η συσκευή.</p>
      <p class="row"><button class="primary" id="exp">⬇ Εξαγωγή αντιγράφου</button><button id="imp">⬆ Επαναφορά από αντίγραφο</button></p>
      <p class="muted small">Η επαναφορά <b>αντικαθιστά</b> τα δεδομένα αυτής της συσκευής.</p>
    </div>
    <div class="card">
      <h2>Συσκευή</h2>
      <p class="small">Τμήματα: ${S.sections.length} · Μαθητές: ${S.students.length} · Μαθήματα: ${S.courses.length} · Ώρες: ${S.lessons.length} · Διαγωνίσματα: ${S.tests.length}</p>
      <p><button class="danger" id="wipe">Διαγραφή όλων των δεδομένων από τη συσκευή</button></p>
    </div>`;
  bindSettingsCard(S, persist, toToday => { if (toToday) UI.view = 'today'; render(); });
  $('#st').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const m = String(f.get('endA')).match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!m) return toast('Ημερομηνία σε μορφή ΗΗ/Μ, π.χ. 20/1.', 'err');
    S.teacher.name = String(f.get('name')).trim();
    S.settings.school = String(f.get('school')).trim();
    S.settings.endA = `${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    S.settings.director = f.get('director') === 'on';
    await persist(); toast('Αποθηκεύτηκε.'); render();
  };
  (async () => {
    const box = $('#bioBox'); if (!box) return;
    const on = await store.bioEnrolled();
    if (on) {
      box.innerHTML = `<p><span class="okc">✓ Ενεργό σε αυτή τη συσκευή.</span> Η εφαρμογή ανοίγει με Face ID ή δακτυλικό· ο κωδικός δουλεύει πάντα.</p>
        <button id="bioOff">Απενεργοποίηση</button>`;
      $('#bioOff').onclick = async () => { await store.bioDisable(); toast('Απενεργοποιήθηκε.'); render(); };
    } else if (!store.bioSupported()) {
      box.innerHTML = '<p>Αυτός ο browser δεν υποστηρίζει βιομετρικά.</p>';
    } else {
      box.innerHTML = `<p>Ανοίξτε την εφαρμογή με Face ID ή δακτυλικό αντί για τον κωδικό, <b>σε αυτή τη συσκευή</b>. Ο κωδικός θα δουλεύει πάντα.</p>
        <button class="primary" id="bioOn">Ενεργοποίηση</button>`;
      $('#bioOn').onclick = async () => {
        try { await store.bioEnroll(S.teacher.name); toast('Ενεργοποιήθηκε.'); render(); }
        catch (err) { toast(err.message, 'err'); }
      };
    }
  })();
  fillCloudBox();
  (async () => {
    const box = $('#recBox'); if (!box) return;
    const r = await store.recInfo();
    box.innerHTML = r
      ? `<p><span class="okc">✓ Υπάρχει</span> (δημιουργήθηκε ${fmtDate(new Date(r.at).toISOString().slice(0, 10))}). Αν τον χάσατε ή φοβάστε ότι τον είδε κάποιος, φτιάξτε νέο· ο παλιός θα πάψει να ισχύει.</p>
        <button id="recNew">Νέος κωδικός ανάκτησης</button>`
      : `<p class="warn">Δεν έχετε κωδικό ανάκτησης. Αν ξεχάσετε τον κωδικό σας, τα δεδομένα <b>χάνονται</b>.</p>
        <button class="primary" id="recNew">Δημιουργία κωδικού ανάκτησης</button>`;
    $('#recNew').onclick = async () => {
      if (r && !confirm('Ο τωρινός κωδικός ανάκτησης θα πάψει να ισχύει (και στα επόμενα αντίγραφα). Συνέχεια;')) return;
      try { const code = await store.recCreate(); wrapsChanged(); screenRecovery(code, false); } catch (err) { toast(err.message, 'err'); }
    };
  })();
  $('#pw').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (f.get('p1') !== f.get('p2')) return toast('Οι νέοι κωδικοί δεν ταιριάζουν.', 'err');
    try { await store.changePassword(String(f.get('old')), String(f.get('p1'))); wrapsChanged(); e.target.reset(); toast('Ο κωδικός άλλαξε' + (cloudOn(S) ? ' — και στις άλλες συσκευές σας μετά τον συγχρονισμό.' : '.')); render(); }
    catch (err) { toast(err.message, 'err'); }
  };
  $('#ax').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target), from = String(f.get('from')), to = String(f.get('to'));
    const agg = new Map();
    for (const l of S.lessons) {
      if (l.date < from || l.date > to) continue;
      // απλές απουσίες και ωριαίες απομακρύνσεις (αιτία 1) σε χωριστές γραμμές
      for (const am of l.absent) { const k = am + '|' + l.date + '|' + ((l.removed || []).includes(am) ? 1 : ''); agg.set(k, (agg.get(k) || 0) + 1); }
    }
    if (!agg.size) return toast('Δεν υπάρχουν απουσίες σε αυτό το διάστημα.', 'warn');
    const rows = [...agg].map(([k, count]) => { const [am, date, cause] = k.split('|'); const st = S.students.find(s => s.am === am) || { surname: '', first: '' };
      return { am, surname: st.surname, first: st.first, date, count, cause }; })
      .sort((a, b) => a.date.localeCompare(b.date) || (a.surname + a.first).localeCompare(b.surname + b.first, 'el'));
    download(`apousies_${from}_${to}.xls`, buildAbsencesXls(rows));
  };
  $('#exp').onclick = async () => download(`pyli-ekpaideutikon-${today()}.tapp`, await store.exportBackup(S), 'application/json');
  $('#imp').onclick = () => restoreFlow(false);
  $('#wipe').onclick = async () => {
    if (prompt('Θα διαγραφούν οριστικά όλα τα δεδομένα από αυτή τη συσκευή. Γράψτε ΔΙΑΓΡΑΦΗ για επιβεβαίωση.') !== 'ΔΙΑΓΡΑΦΗ') return;
    await store.wipe(); S = null; UI.view = 'roll'; render();
  };
}

function fillCloudBox() {
  const box = $('#cloudBox'); if (!box) return;
  const P = portalOf(S);
  if (!P.token) {
    box.innerHTML = '<p>Για να έχετε τα ίδια δεδομένα σε κινητό και υπολογιστή, συνδεθείτε πρώτα με την Πύλη (παραπάνω).</p>';
    return;
  }
  if (!P.cloud) {
    box.innerHTML = `<p>Κινητό και υπολογιστής κρατούν τα ίδια δεδομένα αυτόματα. Τα δεδομένα ανεβαίνουν στην Πύλη <b>κρυπτογραφημένα σε αυτή τη συσκευή</b> με το κλειδί σας· η Πύλη και ο διαχειριστής <b>δεν μπορούν να τα διαβάσουν</b>. Λειτουργεί και ως αυτόματο αντίγραφο ασφαλείας.</p>
      <p><button class="primary" id="cOn">Ενεργοποίηση</button></p>
      <p class="muted small">Στη δεύτερη συσκευή: ανοίξτε την εφαρμογή και επιλέξτε «Φέρτε τα δεδομένα σας μέσω της Πύλης».</p>`;
    $('#cOn').onclick = async () => { await cloudEnable(S); toast(cloudStatus.state === 'error' ? cloudStatus.error : 'Ο συγχρονισμός ενεργοποιήθηκε.', cloudStatus.state === 'error' ? 'err' : 'ok'); render(); };
    return;
  }
  const st = cloudStatus;
  box.innerHTML = `<p>${st.state === 'error' ? `<span class="warnc">⚠ ${h(st.error)}</span>` : st.state === 'busy' ? 'Συγχρονισμός…' : `<span class="okc">✓ Ενεργός</span>${st.at ? ' · τελευταίος ' + new Date(st.at).toLocaleString('el-GR') : ''}`}</p>
    ${st.mismatch ? `<p>Η άλλη συσκευή σας στήθηκε χωριστά, με δικό της κλειδί. Για να ενωθούν, γράψτε τον <b>κωδικό της εφαρμογής της άλλης συσκευής</b>: τα δεδομένα των δύο θα συνδυαστούν και αυτή η συσκευή θα ανοίγει πλέον με εκείνον τον κωδικό.</p>
      <p><button class="primary" id="cJoin">Ένωση με την άλλη συσκευή</button></p>` : ''}
    <p class="row"><button id="cNow">Συγχρονισμός τώρα</button><button id="cOff">Απενεργοποίηση</button></p>
    <p class="muted small">Οι αλλαγές ανεβαίνουν λίγα δευτερόλεπτα μετά την αποθήκευση· της άλλης συσκευής έρχονται όταν ανοίγετε την εφαρμογή και κάθε 2 λεπτά.</p>`;
  $('#cNow').onclick = async () => { await syncNow(); fillCloudBox(); if (cloudStatus.state === 'ok') toast('Συγχρονίστηκε.'); };
  $('#cOff').onclick = async () => {
    if (!confirm('Απενεργοποίηση του συγχρονισμού σε αυτή τη συσκευή;')) return;
    const del = confirm('Να σβηστούν και τα κρυπτογραφημένα δεδομένα από την Πύλη;\n\nΟΚ = σβήσιμο (οι άλλες συσκευές σας σταματούν να συγχρονίζονται)\nΆκυρο = παραμένουν');
    try { await cloudDisable(S, del); toast('Ο συγχρονισμός απενεργοποιήθηκε.'); } catch (err) { toast(err.message, 'err'); }
    render();
  };
  if ($('#cJoin')) $('#cJoin').onclick = async () => {
    const pw = prompt('Κωδικός της εφαρμογής της άλλης συσκευής (ή ο κωδικός ανάκτησής της):'); if (!pw) return;
    try {
      const via = await joinOther(pw);
      if (via === 'rec') await askNewPassword();
      toast('Οι συσκευές ενώθηκαν.'); render();
    } catch (err) { toast(err.message, 'err'); }
  };
}

async function restoreFlow(fromSetup) {
  const file = await pickFile('.tapp,application/json'); if (!file) return;
  if (!fromSetup && !confirm('Τα δεδομένα αυτής της συσκευής θα αντικατασταθούν από το αντίγραφο. Συνέχεια;')) return;
  const pw = prompt('Κωδικός του αντιγράφου (ή ο κωδικός ανάκτησης):'); if (!pw) return;
  try {
    // ο κωδικός και ο κωδικός ανάκτησης της συσκευής γίνονται ίδιοι με του αντιγράφου
    const r = await store.restoreBackup(await file.text(), pw);
    S = migrate(r.data);
    if (r.via === 'rec') await askNewPassword();
    toast('Η επαναφορά ολοκληρώθηκε.');
    if (!(await store.recInfo())) return screenRecovery(await store.recCreate(), true);   // παλιό αντίγραφο χωρίς κωδικό ανάκτησης
    render();
  } catch (err) { toast(err.message, 'err'); }
}

/* ================= εκκίνηση ================= */
{ // χριστουγεννιάτικη διακόσμηση 10/12–7/1 (απενεργοποιείται από το ❄ κάτω δεξιά)
  const d = new Date(), md = (d.getMonth() + 1) * 100 + d.getDate();
  if (md >= 1210 || md <= 107) { const x = document.createElement('script'); x.src = 'xmas.js'; x.defer = true; document.head.append(x); }
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
let hiddenAt = 0;   // κλείδωμα αν η εφαρμογή μείνει στο παρασκήνιο πάνω από 10 λεπτά
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (store.isOpen() && Date.now() - hiddenAt > 10 * 60 * 1000) lock();
  else if (store.isOpen() && S && UI.view === 'today') autoSync(S, persist).then(ch => { if (ch && UI.view === 'today' && store.isOpen()) render(); });   // π.χ. νέα αλλαγή ημέρας
});
render();
