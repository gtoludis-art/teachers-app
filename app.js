import { ic } from './icons.js';
import { sendBoxHtml, bindSendBox, regCardHtml, fillRegCard } from './grbox.js';
import { sign as sigSign, fingerprint as sigFp } from './sig.js';
import { store } from './store.js';
import { $, $$, h, uid, upper, fullName, byName, today, fmtDate, dayName, periodOf, PERIODS, inWords, avg, fmt1, toast, download, pickFile, stKey, nmShort } from './util.js';
import { parseStudentList, parseGradeTemplate, fillGradeTemplate, buildAbsencesXls } from './xls.js';
import { quizSection, stopCamera } from './quizui.js';
import { viewLeaves, stopScan, isDirection } from './leavesui.js';
import { viewToday, settingsCard, bindSettingsCard, autoSync, connected, portalOf, portalLogin, portalApi, sync as portalSync, pushRefresh, PORTAL, matchCourse } from './portal.js';
import { viewCoffee, cupsStop } from './coffee.js';
import { viewExams } from './exams.js';
import { viewSyl, loadSyl } from './syl.js';
import { viewHl, loadHl } from './hl.js';
import { viewTt, loadTt } from './tt.js';
import { initCloud, schedule, syncNow, status as cloudStatus, cloudOn, enable as cloudEnable, disable as cloudDisable, joinOther, fetchRemote, adoptRemote, wrapsChanged, pending as cloudPending } from './cloud.js';
// στο κινητό κυλάει το #main (όχι η σελίδα): το scrollTo της εφαρμογής πηγαίνει και εκεί
{ const st = window.scrollTo.bind(window); window.scrollTo = (x, y) => { st(x, y); const m = document.getElementById('main'); if (m && m.scrollHeight > m.clientHeight) m.scrollTop = typeof x === 'object' ? (x?.top || 0) : (y || 0); }; }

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
// ποιος χρησιμοποιεί την εφαρμογή σε αυτή τη συσκευή (μόνο όνομα και όνομα χρήστη Πύλης, για την οθόνη ξεκλειδώματος)
const rememberWho = () => { try { if (S) localStorage.setItem('pyli.who', JSON.stringify({ name: S.teacher?.name || '', user: S.portal?.user?.username || '' })); } catch { /* χωρίς αποθήκευση */ } };
const readWho = () => { try { return JSON.parse(localStorage.getItem('pyli.who') || 'null'); } catch { return null; } };
const persist = async () => { await store.save(S); schedule(); rememberWho(); };   // κάθε αποθήκευση → συγχρονισμός σε λίγα δευτερόλεπτα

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

/* ================= είσοδος: ένας κωδικός, της Πύλης =================
 * Η εφαρμογή ανοίγει με το όνομα χρήστη και τον κωδικό της Πύλης. Ο ίδιος κωδικός κρυπτογραφεί τα δεδομένα
 * στη συσκευή (το κλειδί δεδομένων είναι «τυλιγμένο» με αυτόν), οπότε ανοίγει και χωρίς internet.
 * Αν ο κωδικός της Πύλης αλλάξει, ζητείται μία φορά ο προηγούμενος (ή ο κωδικός ανάκτησης). */
const askCode = async () => (prompt('Ο 6ψήφιος κωδικός από την εφαρμογή επαλήθευσης (Google Authenticator κ.λπ.):') || '').replace(/\s/g, '');
const SCHOOL = '2ο ΕΠΑΛ Κομοτηνής';
const brandH = `<h1 class="brand">Πύλη Εκπαιδευτικών<small>${SCHOOL}</small></h1>`;

// μετά το άνοιγμα: σύνδεση με την Πύλη στο παρασκήνιο, αν δεν υπάρχει ήδη, και ενεργός συγχρονισμός συσκευών
let PW_HINT = null, autoJoinTried = false;   // ο κωδικός της εισόδου, μόνο στη μνήμη όσο η εφαρμογή είναι ανοιχτή (για αυτόματη ένωση συσκευών)
async function portalBg(u, p) {
  PW_HINT = p; autoJoinTried = false;
  const P = portalOf(S);
  if (P.cloud === undefined) P.cloud = true;
  if (P.token || !u || !navigator.onLine) return;
  try {
    const r = await portalLogin(u, p, askCode);
    if (!r || !S) return;
    P.token = r.token; P.user = r.user;
    await persist();
    await portalSync(S, persist).catch(() => {});
    schedule(300);
    if (UI.view === 'today' || UI.view === 'settings') render();
  } catch { /* χωρίς σύνδεση ή άλλος χρήστης: η εφαρμογή δουλεύει κανονικά */ }
}

// Αυτόματο Face ID / δακτυλικό: μόλις ανοίγει η εφαρμογή και όταν επιστρέφετε σε αυτή κλειδωμένη
// (όχι αμέσως μετά από χειροκίνητο κλείδωμα). Αν το κινητό ζητά πάτημα ή ακυρωθεί, μένει το κουμπί.
let bioAuto = true;
function tryBioAuto() {
  const b = $('#bio');
  if (!bioAuto || !b || document.visibilityState !== 'visible') return;
  bioAuto = false; b.dataset.auto = '1'; b.click();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !store.isOpen() && $('#bio')) { bioAuto = true; setTimeout(tryBioAuto, 250); }
});

async function screenLogin() {
  const has = await store.exists();
  const bio = has && await store.bioEnrolled();
  const who = readWho();
  $('#app').innerHTML = `
    <div class="card narrow">
      ${brandH}
      ${bio ? '<p><button class="primary wide" id="bio">🔓 Άνοιγμα με Face ID / δακτυλικό</button></p><p class="muted small center">ή με τα στοιχεία της Πύλης:</p>' : ''}
      <form id="f">
        <label>Όνομα χρήστη <input name="u" value="${h(who?.user || '')}" required autocomplete="username" autocapitalize="none" spellcheck="false" ${who?.user ? '' : 'autofocus'}></label>
        <label>Κωδικός <input name="p" type="password" required autocomplete="current-password" ${who?.user && !bio ? 'autofocus' : ''}></label>
        <button class="${bio ? '' : 'primary'}" id="go">Είσοδος</button>
      </form>
      <p class="muted small">Τα ίδια στοιχεία με την Πύλη Εκπαιδευτικών. ${has ? 'Ανοίγει και χωρίς internet.' : 'Την πρώτη φορά σε μια συσκευή χρειάζεται internet.'}</p>
      <p class="muted small center">${has ? '<button class="link" id="forgot">Ξέχασα τον κωδικό</button>' : '<button class="link" id="restore">Επαναφορά από αρχείο αντιγράφου</button>'}</p>
    </div>`;
  if ($('#forgot')) $('#forgot').onclick = screenForgot;
  if ($('#restore')) $('#restore').onclick = () => restoreFlow(true);
  if (bio) $('#bio').onclick = async () => {
    const auto = $('#bio')?.dataset.auto === '1'; if ($('#bio')) $('#bio').dataset.auto = '';
    try { S = migrate(await store.bioUnlock()); opened(); } catch (err) { if (!auto) toast(err.message, 'err'); }
  };
  if (bio) setTimeout(tryBioAuto, 300);
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), u = String(f.get('u')).trim(), p = String(f.get('p'));
    const btn = $('#go'); btn.disabled = true; btn.textContent = 'Είσοδος…';
    const fail = msg => { toast(msg, 'err'); btn.disabled = false; btn.textContent = 'Είσοδος'; };
    if (has) {
      // 1. στη συσκευή, με τον κωδικό (και χωρίς internet)
      try { S = migrate(await store.unlock(p)); } catch { S = null; }
      if (S) { opened(); portalBg(u, p); return; }
      // 2. ο κωδικός δεν ανοίγει τα δεδομένα της συσκευής: είναι σωστός στην Πύλη;
      let r;
      try { r = await portalLogin(u, p, askCode); }
      catch (err) { return fail(err.offline ? 'Λάθος κωδικός (ή χωρίς internet για έλεγχο στην Πύλη).' : err.message); }
      if (!r) return fail('Η σύνδεση ακυρώθηκε.');
      // 2α. άλλη συσκευή σας έχει ήδη περάσει στον νέο κωδικό: το ίδιο κλειδί ανοίγει και τα δεδομένα εδώ
      try {
        const remote = await fetchRemote(r.token);
        if (remote.data) {
          const d = await store.unlockViaRemote(remote.data, p);
          if (d) { S = migrate(d); Object.assign(portalOf(S), { token: r.token, user: r.user }); await persist(); opened(); return; }
        }
      } catch { /* συνεχίζουμε με τον προηγούμενο κωδικό */ }
      return screenOldPassword({ u, p, r, local: true });
    }
    // νέα συσκευή: σύνδεση στην Πύλη και δεδομένα από τις άλλες συσκευές, αν υπάρχουν
    let r, remote;
    try { r = await portalLogin(u, p, askCode); if (!r) return fail('Η σύνδεση ακυρώθηκε.'); remote = await fetchRemote(r.token); }
    catch (err) { return fail(err.message); }
    const P = { token: r.token, user: r.user, data: null, syncedAt: '', map: {}, cloud: true };
    if (remote.data) {
      try { await adoptRemote(remote, p, P); opened(); return; }
      catch { return screenOldPassword({ u, p, r, remote, P }); }
    }
    S = EMPTY();
    S.teacher.name = r.user?.name || u;
    S.settings.school = SCHOOL;
    S.portal = P;
    await store.create(p, S);
    UI.view = 'classes';
    screenRecovery(await store.recCreate(), true);
  };
}

// ο κωδικός της Πύλης είναι σωστός, αλλά τα δεδομένα είναι κλειδωμένα με προηγούμενο κωδικό: ζητείται μία φορά
function screenOldPassword({ u, p, r, local, remote, P }) {
  $('#app').innerHTML = `
    <div class="card narrow">
      ${brandH}
      <h2>Μία φορά: ο προηγούμενος κωδικός</h2>
      <p class="small">Συνδεθήκατε στην Πύλη. Τα δεδομένα ${local ? 'αυτής της συσκευής' : 'από τις άλλες συσκευές σας'} είναι όμως κλειδωμένα με τον <b>προηγούμενο κωδικό</b>:
        τον κωδικό που είχε η εφαρμογή ή τον παλιό κωδικό της Πύλης. Γράψτε τον μία φορά· από εδώ και πέρα η εφαρμογή θα ανοίγει με τον κωδικό της Πύλης.</p>
      <form id="f">
        <label>Προηγούμενος κωδικός ή κωδικός ανάκτησης <input name="old" type="password" required autocomplete="off"></label>
        <button class="primary" id="go">Άνοιγμα</button>
      </form>
      ${local ? '' : '<p class="small"><button class="link" id="fresh">Δεν τον θυμάμαι — ξεκινώ με κενή εφαρμογή σε αυτή τη συσκευή</button></p>'}
      <p><button class="link" id="back">← Πίσω</button></p>
    </div>`;
  $('#back').onclick = () => render();
  if ($('#fresh')) $('#fresh').onclick = async () => {
    if (!confirm('Θα ξεκινήσει κενή εφαρμογή σε αυτή τη συσκευή, χωρίς συγχρονισμό με τις άλλες. Συνέχεια;')) return;
    S = EMPTY(); S.teacher.name = r.user?.name || u; S.settings.school = SCHOOL; S.portal = { ...P, cloud: false };
    await store.create(p, S); UI.view = 'classes'; screenRecovery(await store.recCreate(), true);
  };
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const old = String(new FormData(e.target).get('old'));
    try {
      if (local) {
        try { S = migrate(await store.unlock(old)); }
        catch { S = migrate(await store.recUnlock(old)); }
        Object.assign(portalOf(S), { token: r.token, user: r.user });
      } else {
        await adoptRemote(remote, old, P);
      }
      await store.setPassword(p);      // από εδώ και πέρα: ο κωδικός της Πύλης
      PW_HINT = p; autoJoinTried = false;
      await persist();
      wrapsChanged();
      toast('Έγινε. Από εδώ και πέρα η εφαρμογή ανοίγει με τον κωδικό της Πύλης.');
      opened();
    } catch { toast('Ούτε ο προηγούμενος κωδικός ούτε ο κωδικός ανάκτησης ταιριάζουν.', 'err'); }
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
  $('#go').onclick = () => { if (first) opened(); else { UI.view = 'settings'; render(); } };
}

/* ================= σκελετός ================= */
/* Μενού: στο κινητό κάτω μπάρα με τα 4 της τάξης + «Άλλα»· στον υπολογιστή μία γραμμή πάνω.
 * Τα δύο «Διαγωνίσματα» (ημερολόγιο σχολείου και οι βαθμοί τους) είναι ένα κουμπί με δύο υπο-καρτέλες. */
const TABS = { today: 'Σήμερα', roll: 'Απουσίες', grades: 'Βαθμοί', excal: 'Διαγωνίσματα', tt: 'Ωρολόγιο', syl: 'Ύλη', hl: 'Υπόλοιπο ωρών', coffee: 'Coffee corner', leaves: 'Άδειες', classes: 'Τμήματα & μαθήματα', portal: 'Πύλη', settings: 'Ρυθμίσεις' };
const BNAV = [['today', '🏠', 'Σήμερα'], ['roll', '✅', 'Απουσίες'], ['grades', '⭐', 'Βαθμοί'], ['excal', '📅', 'Διαγωνίσματα'], ['more', '☰', 'Άλλα']];
const MORE = [['tt', '🗓', 'Ωρολόγιο', 'Το πρόγραμμά σας, τμήματα, συνάδελφοι'], ['syl', '📖', 'Διδαχθείσα ύλη', 'Τι διδάχτηκε σε κάθε τμήμα'], ['hl', '⏳', 'Υπόλοιπο ωρών', 'Πόσες ώρες μένουν σε κάθε μάθημα'], ['coffee', '☕', 'Coffee corner', 'Θέματα και καφές με τους συναδέλφους'], ['leaves', '📝', 'Άδειες', 'Αιτήσεις και αποφάσεις'],
  ['classes', '👥', 'Τμήματα & μαθήματα', 'Μαθητές, μαθήματα, εισαγωγή από myschool'], ['portal', '🏫', 'Σελίδες Πύλης', 'Ρυθμίσεις ύλης, εκδρομές, λογαριασμός'],
  ['settings', '⚙️', 'Ρυθμίσεις', 'Σύνδεση, συγχρονισμός, κωδικός ανάκτησης']];
const isPsych = () => !!S?.portal?.user?.psych;
const PSY_TABS = { today: 'Σήμερα', meet: 'Συναντήσεις', classes: 'Μαθητές', settings: 'Ρυθμίσεις' };
const PSY_BNAV = [['today', '🏠', 'Σήμερα'], ['meet', '🗓', 'Συναντήσεις'], ['classes', '👥', 'Μαθητές'], ['settings', '⚙️', 'Ρυθμίσεις']];
const TITLES = { ...TABS, meet: 'Συναντήσεις μαθητών', tests: 'Διαγωνίσματα', tt: 'Ωρολόγιο', syl: 'Διδαχθείσα ύλη', hl: 'Υπόλοιπο ωρών', coffee: 'Coffee corner', portal: 'Πύλη', more: 'Περισσότερα' };
const groupTop = v => v === 'tests' ? 'excal' : v;                                          // καρτέλα πάνω (υπολογιστής)
const groupBottom = v => v === 'tests' ? 'excal' : MORE.some(([k]) => k === v) ? 'more' : v;   // κουμπί κάτω (κινητό)

function go(v) {
  if (UI.view === 'coffee' && v !== 'coffee') cupsStop();
  UI.view = v; UI.cfTopic = null; UI.back = null; UI.sub = null; UI.testId = null; UI.lessonId = null; UI.sylTr = null; UI.sylKey = null; UI.sylDate = null;
  render(); window.scrollTo(0, 0);
}

function render() {
  stopCamera(); stopScan();
  if (!store.isOpen() || !S) return screenLogin();
  const top = groupTop(UI.view), bot = groupBottom(UI.view);
  const tabs = isPsych() ? PSY_TABS : TABS, bnav = isPsych() ? PSY_BNAV : BNAV;
  const on = (a, b) => a === b ? 'class="on" aria-current="page"' : '';
  $('#app').innerHTML = `
    <header class="top">
      <div class="brand"><b>${h(TITLES[UI.view] || 'Πύλη Εκπαιδευτικών')}</b><small>Πύλη Εκπαιδευτικών · 2ο ΕΠΑΛ Κομοτηνής</small></div><span class="muted small ell who">${h(S.teacher.name)}</span>
      <button id="cloud" class="ghost" hidden></button>
      <button id="lock" class="ghost" title="Κλείδωμα" aria-label="Κλείδωμα">${ic('lock')}</button>
    </header>
    <nav class="tabs">${Object.entries(tabs).map(([k, l]) => `<button data-v="${k}" ${on(k, top)}>${ic(k)}${l}</button>`).join('')}</nav>
    ${top === 'excal' ? `<div class="subnav"><span class="seg"><button data-v="excal" ${on('excal', UI.view)}>${ic('excal')}Ημερολόγιο</button><button data-v="tests" ${on('tests', UI.view)}>${ic('tests')}Οι βαθμοί</button></span></div>` : ''}
    <main id="main"></main>
    <nav class="bnav" aria-label="Μενού">${bnav.map(([k, i, l]) => `<button data-v="${k}" ${on(k, bot)}><span class="i">${ic(k)}</span>${l}</button>`).join('')}</nav>
    <div id="print" aria-hidden="true"></div>`;
  $('#lock').onclick = lock;
  $('#cloud').onclick = () => syncNow();
  cloudBadge();
  $$('.tabs button, .bnav button, .subnav button').forEach(b => b.onclick = () => go(b.dataset.v));
  const gs = () => go('settings');
  ({ today: () => viewToday({ S, persist, UI, openRoll, goSettings: gs, openMeet: () => go('meet'), openSyl: (k, d) => { Object.assign(UI, { view: 'syl', sylKey: k, sylTr: null, sylDate: d, back: 'today' }); render(); window.scrollTo(0, 0); } }),
     hl: () => viewHl({ S, persist, UI, goSettings: gs }), tt: () => viewTt({ S, persist, UI, goSettings: gs }),
     syl: () => viewSyl({ S, persist, UI, goSettings: gs, back: () => go(UI.back || 'more') }), coffee: () => viewCoffee({ S, persist, UI, goSettings: gs }), excal: () => viewExams({ S, persist, UI, goSettings: gs }),
     roll: viewRoll, tests: viewTests, grades: viewGrades, classes: () => { viewClasses(); if (isPsych() && !UI.sub) $$('#main > .card')[1]?.remove(); }, leaves: () => viewLeaves({ S, persist }), portal: viewPortal, settings: viewSettings, more: viewMore, meet: viewMeet })[UI.view]();
}

function viewMore() {
  $('#main').innerHTML = `<div class="card more-list">${MORE.map(([k, i, l, d]) => `<button class="more-i" data-v="${k}"><span class="i">${ic(k)}</span><span class="grow"><b>${l}</b><small class="muted">${d}</small></span><span class="muted" aria-hidden="true">›</span></button>`).join('')}</div>`;
  $$('.more-i').forEach(b => b.onclick = () => go(b.dataset.v));
}

/* ================= σελίδες της Πύλης, χωρίς δεύτερη σύνδεση (sso.php) ================= */
const WEB_PAGES = [['my', 'Οι ώρες μου', 'Οι δηλώσεις ωρών σας'], ['syllabus', 'Διδαχθείσα ύλη', 'Βιβλία, ύλη Υπουργείου, νέα παρακολούθηση'],
  ['trips', 'Εκδρομές & δράσεις', ''], ['absences', 'Απουσίες τμήματος', 'Υπεύθυνοι τμήματος · εξαιρέσεις'],
  ['account', 'Ο λογαριασμός μου', 'Αλλαγή κωδικού'], ['guide', 'Οδηγός χρήσης', '']];
function viewPortal() {
  const P = portalOf(S);
  if (!P.token) {
    $('#main').innerHTML = '<div class="card"><h2>🏫 Πύλη</h2><p>Χρειάζεται σύνδεση με την Πύλη.</p><p><button class="primary" id="goConn">Σύνδεση</button></p></div>';
    $('#goConn').onclick = () => { UI.view = 'settings'; render(); }; return;
  }
  const list = P.user?.direction ? [['home', 'Όλη η Πύλη', 'Για τη Διεύθυνση: αναθέσεις, αλλαγές ημέρας, άδειες…'], ...WEB_PAGES]
    : P.user?.role === 'registrar' ? [['assign', 'Αναθέσεις', 'Καταχωρητής: αλλαγές αναθέσεων'], ...WEB_PAGES] : WEB_PAGES;
  $('#main').innerHTML = `<div class="card"><h2>🏫 Πύλη</h2>
    <p class="small muted">Σελίδες της Πύλης· ανοίγουν σε νέο παράθυρο χωρίς δεύτερη σύνδεση.</p>
    <div class="tiles">${list.map(([k, l, d]) => `<button class="tile webp" data-p="${k}"><b>${h(l)}</b>${d ? `<span class="small muted">${h(d)}</span>` : ''}</button>`).join('')}</div>
    <p class="muted small">Αν αλλάξετε τον κωδικό σας («Ο λογαριασμός μου»), την επόμενη φορά η εφαρμογή θα ζητήσει μία φορά και τον προηγούμενο.</p></div>`;
  $$('.webp').forEach(b => b.onclick = () => openWeb(b.dataset.p));
}
async function openWeb(page) {
  const w = window.open('', '_blank');      // ανοίγει αμέσως (με το πάτημα), για να μην μπλοκαριστεί
  try {
    const r = await portalApi(S, 'web_link', { method: 'POST', body: { page } });
    if (w) w.location.href = PORTAL + r.url; else location.href = PORTAL + r.url;
  } catch (e) { if (w) w.close(); toast(e.message, 'err'); }
}

async function lock() {
  if (cloudOn(S) && cloudPending()) { try { await syncNow(); } catch { /* θα γίνει στο επόμενο άνοιγμα */ } }
  store.lock(); S = null; PW_HINT = null;
  if (updateReady) return updateReady();   // νέα έκδοση: φορτώνεται τώρα που κλείδωσε
  render();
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
    // δύο συσκευές στήθηκαν χωριστά: αφού πλέον ανοίγουν και οι δύο με τον κωδικό της Πύλης, ενώνονται αυτόματα
    if (cloudStatus.mismatch && PW_HINT && !autoJoinTried && store.isOpen()) {
      autoJoinTried = true;
      joinOther(PW_HINT).then(() => { toast('Οι συσκευές σας ενώθηκαν: τα δεδομένα τους συνδυάστηκαν.'); render(); syncNow(); })
        .catch(() => { if (UI.view === 'settings') fillCloudBox(); });
    }
    if (UI.view === 'settings' && !dataChanged && $('#cloudBox')) fillCloudBox();
    if (!dataChanged) return;
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest('#main')) toast('Ήρθαν αλλαγές από την άλλη συσκευή σας.');
    else render();
  },
});

// μετά το ξεκλείδωμα: αρχική οθόνη και σιωπηλή ενημέρωση από την Πύλη
function opened() {
  { const P0 = portalOf(S); if (P0.cloud === undefined && P0.token) P0.cloud = true; }
  rememberWho();
  schedule(300);
  store.recInfo().then(r => { if (!r && store.isOpen()) toast('Δεν έχετε κωδικό ανάκτησης — δημιουργήστε τον στις Ρυθμίσεις.', 'warn'); });
  UI.view = connected(S) || S.portal?.data ? 'today' : S.courses.length ? 'roll' : 'classes';
  render();
  const fromPush = location.hash === '#refresh';   // άνοιγμα από ειδοποίηση: φέρε αμέσως τα νέα στοιχεία
  if (fromPush) history.replaceState(null, '', location.pathname + location.search);
  (fromPush && connected(S) ? portalSync(S, persist).then(() => true).catch(() => false) : autoSync(S, persist))
    .then(async ch => { if (store.isOpen() && await applyExc().catch(() => false) && UI.view === 'roll') render(); if (ch && UI.view === 'today' && store.isOpen()) render(); });
  pushRefresh(S);
  if (connected(S)) { loadSyl(S, persist).catch(() => {}); loadHl(S, persist).catch(() => {}); loadTt(S, persist).catch(() => {}); }   // για το κουμπί «📖» κάθε ώρας στο «Σήμερα»
}
// ειδοποίηση πατήθηκε ενώ η εφαρμογή ήταν ανοιχτή
navigator.serviceWorker?.addEventListener('message', ev => {
  if (ev.data !== 'pyli-refresh' || !store.isOpen() || !S || !connected(S)) return;
  portalSync(S, persist).then(() => applyExc().catch(() => {})).then(() => { UI.view = 'today'; render(); }).catch(() => {});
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
  // υπολογιστής: κουμπιά· κινητό: λίστα επιλογής (5/12/2026)
  return `<label class="cp-sel"><span class="muted small">Μάθημα</span><select id="cpSel">${S.courses.map(c => `
      <option value="${c.id}" ${c.id === UI.courseId ? 'selected' : ''}>${h(c.title)} · ${h(c.secs.map(id => sec(id)?.name).join(', '))}</option>`).join('')}</select></label>
    <div class="chips cp-chips" role="tablist">${S.courses.map(c => `
    <button class="chip ${c.id === UI.courseId ? 'on' : ''}" data-course="${c.id}" title="${h(courseLabel(c))}">
      ${h(c.title)} <span class="muted">${h(c.secs.map(id => sec(id)?.name).join(', '))}</span></button>`).join('')}</div>`;
}
function bindCoursePicker() {
  const pickC = id => { UI.courseId = id; UI.testId = null; UI.lessonId = null; UI.tmpSecs = null; UI.tmpAbs = null; UI.tmpRem = null; render(); };
  $$('[data-course]').forEach(b => b.onclick = () => pickC(b.dataset.course));
  if ($('#cpSel')) $('#cpSel').onchange = e => pickC(e.target.value);
}

/* ================= Συναντήσεις μαθητών (ψυχολόγος) ================= */
// Τα ονόματα μένουν μόνο στη συσκευή (S.meets)· στην Πύλη πηγαίνει μόνο το κλειδί του μαθητή, η ημερομηνία και οι ώρες.
// Οι συνάδελφοι της ώρας βλέπουν μόνο «Συνάντηση στη Διεύθυνση».
let SECTIONS = null;
async function viewMeet() {
  S.meets ||= [];
  const t = today(), H = [1, 2, 3, 4, 5, 6, 7];
  $('#main').innerHTML = `<div class="card"><h2>Νέα συνάντηση</h2>
    <form id="mF">
      <div class="row"><label>Ημερομηνία <input type="date" name="d" value="${UI.meetD || t}" min="${t}" required></label>
        <label>Από <select name="hf">${H.map(x => `<option value="${x}">${x}η ώρα</option>`).join('')}</select></label>
        <label>Έως <select name="ht">${H.map(x => `<option value="${x}">${x}η ώρα</option>`).join('')}</select></label></div>
      ${S.students.length ? `<div class="row"><label>Τμήμα <select name="secId">${S.sections.map(s => `<option value="${s.id}" ${s.id === UI.meetSec ? 'selected' : ''}>${h(s.name)}</option>`).join('')}</select></label>
        <label>Μαθητής <select name="am" required></select></label></div>`
      : `<div class="row"><label>Τμήμα <input name="sec" list="mSecs" autocomplete="off" placeholder="π.χ. Α2"></label>
        <label>Επώνυμο <input name="sn" required autocomplete="off"></label><label>Όνομα <input name="fn" required autocomplete="off"></label></div>
      <p class="small">Για να διαλέγετε τους μαθητές από λίστα, περάστε τα τμήματα από το myschool στο «Μαθητές». Αλλιώς γράψτε το ονοματεπώνυμο όπως στο myschool.</p>`}
      <p class="muted small"> Οι συνάδελφοι της ώρας βλέπουν μόνο «Συνάντηση στη Διεύθυνση» και ο μαθητής σημειώνεται απών με δικαιολογημένη απουσία. Το όνομα μένει μόνο στις συσκευές σας· στην Πύλη πηγαίνει κωδικοποιημένο.</p>
      <p><button class="primary">Δήλωση</button></p></form><datalist id="mSecs"></datalist></div>
    <div class="card"><h2>Οι συναντήσεις μου</h2><div id="mList" class="muted">Φόρτωση…</div></div>`;
  const F = $('#mF'), E = F.elements;
  E.hf.onchange = () => { if (Number(E.ht.value) < Number(E.hf.value)) E.ht.value = E.hf.value; };
  if (E.secId) {
    const fillSt = () => { E.am.innerHTML = studentsOfSecs([E.secId.value]).map(s => `<option value="${h(s.am)}">${h(fullName(s))}</option>`).join(''); };
    E.secId.onchange = () => { UI.meetSec = E.secId.value; fillSt(); };
    fillSt();
  }
  F.onsubmit = async e => {
    e.preventDefault();
    const d = E.d.value, f = Number(E.hf.value), to = Math.max(f, Number(E.ht.value));
    const st = E.am ? S.students.find(s => s.am === E.am.value) : null;
    if (E.am && !st) return toast('Διαλέξτε μαθητή.', 'err');
    const sn = upper(st ? st.surname : E.sn.value), fn = upper(st ? st.first : E.fn.value), secN = st ? (sec(E.secId.value)?.name || '') : E.sec.value.trim();
    if (!d || !sn || !fn) return;
    try {
      const k = await stKey(sn, fn);
      const r = await portalApi(S, 'meet_put', { method: 'POST', body: { d, h_from: f, h_to: to, k } });
      S.meets.push({ id: r.id, d, f, t: to, sec: secN, sn, fn, k });
      UI.meetD = d; await persist(); toast('Η συνάντηση δηλώθηκε.'); viewMeet();
    } catch (err) { toast(err.message, 'err'); }
  };
  const fillSecs = () => { const dl = $('#mSecs'); if (dl && SECTIONS) dl.innerHTML = SECTIONS.map(s => `<option value="${h(s)}">`).join(''); };
  if (SECTIONS) fillSecs(); else portalApi(S, 'sections').then(r => { SECTIONS = r.sections || []; fillSecs(); }).catch(() => {});
  let list;
  try { list = (await portalApi(S, 'meet_list')).meets || []; } catch (e) { if ($('#mList')) $('#mList').textContent = e.message; return; }
  if (UI.view !== 'meet' || !$('#mList')) return;
  const ids = new Set(list.map(m => m.id));
  if (S.meets.some(m => !ids.has(m.id))) { S.meets = S.meets.filter(m => ids.has(m.id)); await persist(); }
  const byId = new Map(S.meets.map(m => [m.id, m]));
  $('#mList').classList.remove('muted');
  $('#mList').innerHTML = list.length ? `<table class="grid"><thead><tr><th>Ημερομηνία</th><th>Ώρες</th><th>Μαθητής</th><th></th></tr></thead><tbody>${list.map(m => {
      const L = byId.get(m.id);
      return `<tr><td>${dayName(m.d).slice(0, 3)} ${fmtDate(m.d)}</td><td>${m.h_from === m.h_to ? m.h_from + 'η' : m.h_from + 'η–' + m.h_to + 'η'}</td>
        <td>${L ? h(L.sn + ' ' + L.fn) + (L.sec ? ` <span class="muted small">${h(L.sec)}</span>` : '') : '<span class="muted small">(δηλώθηκε από άλλη συσκευή)</span>'}</td>
        <td><button class="link mDel" data-id="${m.id}">Διαγραφή</button></td></tr>`; }).join('')}</tbody></table>` : '<p class="muted">Καμία συνάντηση.</p>';
  $$('.mDel').forEach(b => b.onclick = async () => {
    if (!confirm('Διαγραφή της συνάντησης;')) return;
    try { await portalApi(S, 'meet_del', { method: 'POST', body: { id: Number(b.dataset.id) } }); S.meets = S.meets.filter(m => m.id !== Number(b.dataset.id)); await persist(); viewMeet(); }
    catch (e) { toast(e.message, 'err'); }
  });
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
  const conn = connected(S);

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
      ${conn ? '<p class="muted small">Λείπει επειδή είναι με άλλον συνάδελφο (π.χ. γυμναστή); Πατήστε «Είναι με…» δίπλα του: ο/η συνάδελφος το επιβεβαιώνει και η απουσία δικαιολογείται.</p>' : ''}
      <ul class="roll">${list.map((s, i) => `
        <li class="${absent.has(s.am) && !removed.has(s.am) ? 'isabs' : ''}"><button class="st ${removed.has(s.am) ? 'abs rem' : absent.has(s.am) ? 'abs' : ''}" data-am="${s.am}" aria-pressed="${absent.has(s.am)}">
          <span class="n">${i + 1}</span><span class="nm">${h(fullName(s))}</span><span class="mk">${removed.has(s.am) ? 'Απομάκρυνση' : absent.has(s.am) ? 'Απών' : ''}</span></button>${conn ? `<button type="button" class="wbtn" data-am="${s.am}">Είναι με…</button>` : ''}</li>`).join('')}</ul>
      <p class="row"><button class="primary" id="rSave">Αποθήκευση ώρας</button>
        <span class="muted small" id="rCount"></span>
        ${edit ? '<button id="rCancel">Άκυρο</button><button class="danger" id="rDel">Διαγραφή ώρας</button>' : ''}</p>
    </div>
    <div class="card">
      <h2>Ώρες που καταγράψατε <span class="muted small">${recent.length}</span></h2>
      ${recent.length ? `<table class="grid"><thead><tr><th>Ημερομηνία</th><th>Ώρα</th><th>Απόντες</th><th></th></tr></thead><tbody>
        ${recent.slice(0, 40).map(l => `<tr><td>${dayName(l.date).slice(0, 3)} ${fmtDate(l.date)}</td><td>${l.hour ? l.hour + 'η' : '—'}</td>
          <td class="small">${l.absent.length ? l.absent.map(am => h(S.students.find(s => s.am === am)?.surname || am) + ((l.removed || []).includes(am) ? ' (απομ.)' : l.exc?.[am] ? ' (δικ.)' : '')).join(', ') : '<span class="muted">κανείς</span>'}</td>
          <td class="nowrap"><button class="link" data-edit="${l.id}">Διόρθωση</button>${l.pyli === 'ok' ? '<br><span class="okc small" title="Πέρασε στο απουσιολόγιο της Πύλης">✓ Πύλη</span>' : l.pyli ? `<br><span class="warnc small" title="${h(l.pyli)}">⚠ Πύλη</span>` : ''}</td></tr>`).join('')}
      </tbody></table>` : '<p class="muted">Καμία ακόμα.</p>'}
    </div>
    ${attendanceCard(c)}`;
  bindCoursePicker();
  if ($('#rBack')) $('#rBack').onclick = () => { UI.view = UI.back; UI.back = null; UI.lessonId = null; render(); };
  const count = () => { $('#rCount').textContent = `Απόντες: ${$$('.st.abs').length} / ${$$('.st').length}`; };
  count();
  loadRollEx(c, date, hour, !!edit);
  $$('.st').forEach(b => b.onclick = () => {
    // κύκλος: παρών → απών → ωριαία απομάκρυνση → παρών
    const st = b.classList.contains('rem') ? 0 : b.classList.contains('abs') ? 2 : 1;
    b.classList.toggle('abs', st > 0); b.classList.toggle('rem', st === 2);
    b.setAttribute('aria-pressed', st > 0);
    $('.mk', b).textContent = ['', 'Απών', 'Απομάκρυνση'][st];
    b.parentElement.classList.toggle('isabs', st === 1);
    count();
  });
  $$('.wbtn').forEach(b => b.onclick = () => withFlow(c, b.dataset.am));
  // νέα ώρα: με αλλαγή ημέρας/ώρας ξαναζωγραφίζεται (για τις εξαιρέσεις της ώρας), κρατώντας όσους σημειώθηκαν
  const keepTmp = () => { if (!edit) { UI.tmpAbs = $$('.st.abs').map(b => b.dataset.am); UI.tmpRem = $$('.st.rem').map(b => b.dataset.am); } };
  $('#rDate').onchange = e => { UI.rollDate = e.target.value; if (!edit) { keepTmp(); render(); } };
  $('#rHour').onchange = e => { UI.rollHour = e.target.value; if (!edit) { keepTmp(); render(); } };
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
    const exKey = d + '|' + hr + '|' + c.id, exSt = EXST[exKey] || {}, exc = {};
    for (const am of abs) if (!rem.includes(am) && exSt[am]?.st === 'ok') exc[am] = exSt[am].label;
    for (const [am, e] of Object.entries(exSt)) if (e.mine && !abs.includes(am)) portalApi(S, 'with_del', { method: 'POST', body: { d, hour: Number(hr), k: e.k } }).catch(() => {});
    delete EXC[exKey];
    if (edit) Object.assign(edit, { date: d, hour: hr ? Number(hr) : null, absent: abs, removed: rem, secs, exc });
    else S.lessons.push({ id: uid(), courseId: c.id, date: d, hour: hr ? Number(hr) : null, absent: abs, removed: rem, secs, exc });
    UI.lessonId = null; UI.rollHour = hr ? String(Math.min(7, Number(hr) + 1)) : ''; UI.rollDate = d; UI.tmpSecs = null; UI.tmpAbs = null; UI.tmpRem = null;
    if (UI.back) { UI.view = UI.back; UI.back = null; }
    await persist(); toast(`Αποθηκεύτηκε · απόντες: ${abs.length}`); render();
    rollToPortal(edit || S.lessons[S.lessons.length - 1]);
  };
  $$('[data-edit]').forEach(b => b.onclick = () => { UI.lessonId = b.dataset.edit; render(); window.scrollTo(0, 0); });
  if (edit) {
    $('#rCancel').onclick = () => { UI.lessonId = null; if (UI.back) { UI.view = UI.back; UI.back = null; } render(); };
    $('#rDel').onclick = async () => {
      if (!confirm('Διαγραφή αυτής της ώρας;')) return;
      rollToPortal(edit, true);
      S.lessons = S.lessons.filter(l => l.id !== edit.id); UI.lessonId = null; await persist(); render();
    };
  }
}

// «Είναι με…» και «Συνάντηση στη Διεύθυνση» (5/12/2026): ετικέτα δίπλα στο όνομα, από την Πύλη.
// Η Πύλη δεν έχει μαθητές· ταιριάζει μόνο κλειδιά (stKey) που υπολογίζονται εδώ από τα ονόματα της συσκευής.
const EXC = {}, EXST = {};
async function loadRollEx(c, date, hour, isEdit, force) {
  if (!hour || !date || !connected(S)) return;
  const key = date + '|' + hour + '|' + c.id;
  let ex = force ? null : EXC[key];
  if (!ex) {
    try { ex = (await portalApi(S, 'roll_ex', { method: 'POST', body: { d: date, hour: Number(hour) } })).ex || []; }
    catch { return; }
    EXC[key] = ex;
  }
  if (UI.view !== 'roll' || UI.courseId !== c.id || $('#rDate')?.value !== date || String($('#rHour')?.value) !== String(hour)) return;
  const btns = $$('.st');
  const keys = await Promise.all(btns.map(b => { const s = S.students.find(x => x.am === b.dataset.am); return s ? stKey(s.surname, s.first) : null; }));
  const st = EXST[key] = {};
  let n = 0;
  for (const e of ex) {
    const i = keys.indexOf(e.k);
    if (i < 0) continue;
    const b = btns[i], am = b.dataset.am;
    st[am] = { k: e.k, label: e.label, st: e.st, mine: !!e.mine };
    $('.exl', b)?.remove();
    const t = document.createElement('small'); t.className = 'exl' + (e.st === 'ok' ? ' ok' : e.st === 'no' ? ' no' : '');
    t.textContent = e.label;
    $('.nm', b).appendChild(t);
    if (e.st === 'no') continue;
    n++;
    if (!isEdit && !b.classList.contains('abs')) { b.classList.add('abs'); b.setAttribute('aria-pressed', 'true'); $('.mk', b).textContent = 'Απών'; b.parentElement.classList.add('isabs'); }
  }
  const rc = $('#rCount'); if (rc) rc.textContent = `Απόντες: ${$$('.st.abs').length} / ${$$('.st').length}`;
  $('#rExNote')?.remove();
  if (n) {
    const p = document.createElement('p'); p.id = 'rExNote'; p.className = 'small exn';
    p.textContent = (n === 1 ? '1 μαθητής είναι' : n + ' μαθητές είναι') + ' με άλλον συνάδελφο ή σε συνάντηση στη Διεύθυνση: σημειώνονται απόντες και η απουσία δικαιολογείται όταν επιβεβαιωθεί.';
    $('ul.roll').before(p);
  }
}
// η ώρα της Πύλης που αντιστοιχεί σε μάθημα της συσκευής
function portalHour(c, date, hour) {
  const day = portalOf(S).data?.days?.find(x => x.d === date);
  return day?.hours?.find(x => String(x.hour) === String(hour) && matchCourse(S, x)?.id === c.id) || null;
}
let PEOPLE = null;
async function withFlow(c, am) {
  const date = $('#rDate')?.value, hour = $('#rHour')?.value;
  const st = S.students.find(x => x.am === am);
  if (!st) return;
  if (!date || !hour) return toast('Διαλέξτε πρώτα ημερομηνία και ώρα.', 'err');
  if (date > today()) return toast('Η ώρα δεν έχει γίνει ακόμα.', 'err');
  try { PEOPLE ||= (await portalApi(S, 'people')).people || []; } catch (e) { return toast(e.message, 'err'); }
  const dlg = document.createElement('dialog'); dlg.className = 'pick wdlg';
  dlg.innerHTML = `<form method="dialog">
    <h3>${h(fullName(st))} · είναι με…</h3>
    <p class="small muted">Ο/Η συνάδελφος παίρνει ειδοποίηση για να το επιβεβαιώσει. Μέχρι τότε η απουσία μένει αδικαιολόγητη.</p>
    <input type="search" id="wq" placeholder="Αναζήτηση συναδέλφου…" autocomplete="off">
    <select id="wsel" size="7">${PEOPLE.map(p => `<option value="${p.id}">${h(p.name)}</option>`).join('')}</select>
    <p class="row"><button value="ok" class="primary">Αποστολή</button><button value="cancel" formnovalidate>Άκυρο</button></p></form>`;
  document.body.appendChild(dlg);
  const q = $('#wq', dlg), sel = $('#wsel', dlg);
  q.oninput = () => {
    const v = upper(q.value);
    [...sel.options].forEach(o => { o.hidden = !!v && !upper(o.text).includes(v); });
    const f = [...sel.options].find(o => !o.hidden); if (f) sel.value = f.value;
  };
  dlg.addEventListener('close', async () => {
    const to = Number(sel.value), ok = dlg.returnValue === 'ok';
    dlg.remove();
    if (!ok) return;
    if (!to) return toast('Διαλέξτε συνάδελφο.', 'err');
    const hr = portalHour(c, date, hour);
    try {
      await portalApi(S, 'with_put', { method: 'POST', body: { d: date, hour: Number(hour), k: await stKey(st.surname, st.first), nm: nmShort(st),
        secs: hr?.secs || c.secs.map(id => sec(id)?.name).join(', '), subject: hr?.subject || c.title, to } });
      toast(`Στάλθηκε στον/στην ${PEOPLE.find(p => p.id === to)?.name || 'συνάδελφο'} για επιβεβαίωση.`);
      const b = $$('.st').find(x => x.dataset.am === am);
      if (b && !b.classList.contains('abs')) b.click();
      loadRollEx(c, date, hour, true, true);
    } catch (e) { toast(e.message, 'err'); }
  });
  dlg.showModal(); q.focus();
}
// Δικαιολογήσεις που ήρθαν από την Πύλη αφού καταγράφηκε η ώρα (επιβεβαίωση συναδέλφου, συνάντηση στη Διεύθυνση)
async function applyExc() {
  const D = S && portalOf(S).data;
  if (!D) return false;
  const src = new Map();
  for (const w of D.withMine || []) src.set(w.d + '|' + w.hour + '|' + w.k, w.st === 'ok' ? w.label : null);
  for (const m of D.meets || []) src.set(m.d + '|' + m.hour + '|' + m.k, m.label);
  if (!src.size) return false;
  const from = new Date(Date.now() - 30 * 864e5).toLocaleDateString('sv-SE');
  let ch = false;
  for (const l of S.lessons) {
    if (!l.hour || l.date < from) continue;
    for (const am of l.absent) {
      if ((l.removed || []).includes(am)) continue;
      const s = S.students.find(x => x.am === am);
      if (!s) continue;
      const k = l.date + '|' + l.hour + '|' + await stKey(s.surname, s.first);
      if (!src.has(k)) continue;
      const lab = src.get(k);
      if (lab && l.exc?.[am] !== lab) { (l.exc ||= {})[am] = lab; ch = true; }
      else if (!lab && l.exc?.[am]) { delete l.exc[am]; ch = true; }
    }
  }
  if (ch) await persist();
  return ch;
}

// Απουσίες ώρας → απουσιολόγιο της Πύλης (ΑΜ απόντων), για να τις ελέγχει ο/η υπεύθυνος τμήματος με το χειρόγραφο
async function rollToPortal(l, del) {
  if (!l || !l.hour || !connected(S)) return;
  const day = portalOf(S).data?.days?.find(x => x.d === l.date);
  const hr = day?.hours?.find(x => String(x.hour) === String(l.hour) && matchCourse(S, x)?.id === l.courseId);
  if (!hr) { if (!del) { l.pyli = 'Η ώρα δεν βρέθηκε στο πρόγραμμα της Πύλης· οι απουσίες κρατήθηκαν μόνο εδώ.'; await persist(); } return; }
  try {
    const r = await portalApi(S, 'roll_put', { method: 'POST', body: { d: l.date, hour: l.hour, subject: hr.subject, secs: hr.secs,
      absent: del ? [] : l.absent, removed: del ? [] : (l.removed || []), del: !!del } });
    if (del) return;
    l.pyli = 'ok';
    if (r.unknown) toast(`Πύλη: ${r.unknown} μαθητές δεν βρέθηκαν στο τμήμα (ΑΜ).`, 'warn');
  } catch (e) { if (del) return; l.pyli = e.message; toast('Πύλη: ' + e.message, 'warn'); }
  await persist();
  if (UI.view === 'roll') render();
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
// Καρτέλες βαθμολογίας· false = κλειστή (δεν ανοίγει ακόμη για καταχώριση)
const GRADE_TABS = [['A', 'Α΄ τετράμηνο', true], ['B', 'Β΄ τετράμηνο', false], ['W', 'Γραπτά', false]];
const gradeOpen = k => GRADE_TABS.some(([x, , o]) => x === k && o);

function viewGrades() {
  const pick = coursePicker(); if (pick === null) return;
  const c = course(UI.courseId);
  let p = UI.period || periodOf(today(), S);
  if (!gradeOpen(p)) p = GRADE_TABS.find(([, , o]) => o)[0];
  const G = ((S.grades[c.id] ||= {})[p] ||= {});
  const list = courseStudents(c);
  $('#main').innerHTML = `${pick}
    <div class="card">
      <div class="row between">
        <div class="seg gtabs">${GRADE_TABS.map(([k, l, o]) => o ? `<button data-p="${k}" class="${k === p ? 'on' : ''}">${l}</button>` : `<button disabled title="Κλειστό" aria-label="${l} (κλειστό)">${ic('lock')}${l}</button>`).join('')}</div>
        ${connected(S) ? '<button class="primary" id="grSend" title="Αποστολή των βαθμών στον καταχωρητή">📨 Στον καταχωρητή</button>' : '<button class="primary" id="exp">⬇ Αρχείο για myschool</button>'}
      </div>
      ${sendBoxHtml(S, c, p)}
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
      <div class="row between gfoot">${connected(S) ? '<button id="exp">⬇ Αρχείο για myschool</button>' : '<span></span>'}<button id="prn">🖨 Κατάσταση βαθμολογίας</button></div>
    </div>`;
  bindCoursePicker();
  const sum = () => {
    const done = list.filter(s => Number.isInteger(G[s.am])).length;
    $('#gSum').innerHTML = done === list.length ? `<span class="okc">✓ Συμπληρώθηκαν όλοι (${done})</span>` : `Συμπληρώθηκαν ${done} από ${list.length}`;
  };
  sum();
  bindSendBox({ S, persist }, c, p, G, courseLabel(c), render);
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

async function printStatement(c, p, G, list) {
  // ψηφιακή υπογραφή της κατάστασης (ίδιο περιεχόμενο με αυτό που στέλνεται στον καταχωρητή)
  let dsig = '';
  try {
    const grades = Object.fromEntries(list.filter(s => Number.isInteger(G[s.am])).map(s => [s.am, G[s.am]]));
    const doc = await sigSign(S, persist, { v: 1, course: c.title, label: courseLabel(c), period: p, teacher: S.teacher.name, grades });
    const at = new Date(doc.sig.at);
    dsig = `<div class="dsig"><div class="dsig-t">✓ Ψηφιακά υπογεγραμμένη</div>
      <div>από <b>${h(S.teacher.name)}</b> · ${fmtDate(at.toLocaleDateString('sv-SE'))} ${at.toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', hour12: false })}</div>
      <div>Αποτύπωμα: <b class="mono">${await sigFp(doc)}</b> · Κλειδί: <span class="mono">${doc.sig.kid.slice(0, 12).toUpperCase()}</span> · ${Object.keys(grades).length} βαθμοί</div>
      <div class="dsig-n">Εσωτερική ψηφιακή υπογραφή της Πύλης Εκπαιδευτικών (ECDSA P-256). Αν αλλάξει οποιοσδήποτε βαθμός, αλλάζει και το αποτύπωμα. Δεν αποτελεί εγκεκριμένη υπογραφή ΑΠΕΔ.</div></div>`;
  } catch { /* χωρίς υπογραφή (π.χ. πρώτη φορά χωρίς σύνδεση) */ }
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
      ${dsig}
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
  if (UI.sub?.kind === 'assign') return viewAssign();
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
      ${connected(S) ? '<p class="row"><button class="primary" id="fromAssign">⬇ Μαθήματα από τις αναθέσεις μου</button></p><p class="muted small">Τα μαθήματα και τα τμήματά σας έρχονται από τις αναθέσεις της Πύλης. Ή προσθέστε ένα μόνοι σας:</p>'
        : '<p class="muted small">Συνδεθείτε με την Πύλη (Ρυθμίσεις) για να δημιουργούνται τα μαθήματα αυτόματα από τις αναθέσεις σας.</p>'}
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
  const fa = $('#fromAssign');
  if (fa) fa.onclick = async () => {
    if (!S.sections.length) return toast('Πρώτα περάστε τα τμήματά σας από το myschool (βήμα 1).', 'err');
    fa.disabled = true;
    try { const j = await portalApi(S, 'my_assign'); UI.sub = { kind: 'assign', items: j.items || [] }; render(); }
    catch (e) { fa.disabled = false; toast(e.message, 'err'); }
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

/* ----- μαθήματα από τις αναθέσεις της Πύλης ----- */
const secKey = s => upper(s).replace(/[^Α-ΩA-Z0-9]/g, '');
// τμήμα της Πύλης → τμήμα της συσκευής (από το myschool): ίδιο όνομα, αλλιώς ένα μόνο που ταιριάζει στην αρχή, αλλιώς το γονικό
function guessSection(name, parent) {
  const n = secKey(name);
  let s = S.sections.find(x => secKey(x.name) === n);
  if (s) return s.id;
  // υποτμήμα ειδικότητας ή ομάδας: «Γ2.ΓΟΔ» → «ΓΟΔ», «Α1.ΠΛ1» → «ΠΛ1» (έτσι τα ονομάζει το myschool)
  const tail = secKey(String(name).split(/[.]/).slice(1).join(''));
  if (tail) { s = S.sections.find(x => secKey(x.name) === tail); if (s) return s.id; }
  const c = S.sections.filter(x => { const m = secKey(x.name); return m.length >= 2 && (n.startsWith(m) || m.startsWith(n)); });
  if (c.length === 1) return c[0].id;
  if (parent) { const p = secKey(parent); s = S.sections.find(x => secKey(x.name) === p); if (s) return s.id; }
  return '';
}
function assignGroups(items) {
  const by = new Map();
  for (const it of items) {
    const key = String(it.code).replace(/6$/, '5');   // εργαστήριο …5/…6: ένα μάθημα
    let g = by.get(key);
    if (!g) { g = { code: key, title: it.title, lab2: true, secs: [] }; by.set(key, g); }
    if (it.role !== 'LAB2') { g.lab2 = false; g.title = it.title; }
    if (!g.secs.some(s => s.name === it.sec)) g.secs.push({ name: it.sec, guess: guessSection(it.sec, it.parent) });
  }
  return [...by.values()].map(g => ({ ...g, exists: S.courses.some(c => c.code === g.code || (secKey(c.title) === secKey(g.title))) }));
}
function viewAssign() {
  const G = UI.sub.groups ||= assignGroups(UI.sub.items);
  const opts = sel => '<option value="">— κανένα —</option>' + S.sections.map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${h(x.name)}</option>`).join('');
  $('#main').innerHTML = `
    <div class="card">
      <p><button class="link" id="back">← Τμήματα & μαθήματα</button></p>
      <h2>Μαθήματα από τις αναθέσεις σας</h2>
      ${UI.sub.msg ? `<p class="warnc">${h(UI.sub.msg)}</p>` : ''}
      ${G.length ? `<p class="small">Ελέγξτε σε ποιο τμήμα της συσκευής (από το myschool) αντιστοιχεί κάθε τμήμα της Πύλης και πατήστε «Δημιουργία». Όσα υπάρχουν ήδη δεν είναι τσεκαρισμένα.</p>
      ${G.map((g, i) => `<div class="card">
        <label class="inline"><input type="checkbox" class="ag" value="${i}" ${g.exists ? '' : 'checked'}> <b>${h(g.title)}</b></label>
        <span class="muted small">${h(g.code)}${g.lab2 ? ' · 2ος εκπαιδευτικός εργαστηρίου (βαθμό βάζει ο 1ος)' : ''}${g.exists ? ' · υπάρχει ήδη' : ''}</span>
        <div class="small">${g.secs.map((s, j) => `<label class="inline">${h(s.name)} → <select data-g="${i}" data-j="${j}">${opts(s.guess)}</select></label>`).join(' ')}</div>
      </div>`).join('')}
      <p class="row"><button class="primary" id="ok">Δημιουργία επιλεγμένων</button><button id="cancel">Άκυρο</button></p>`
      : '<p class="muted">Δεν βρέθηκαν αναθέσεις για εσάς στην Πύλη για το τρέχον σχολικό έτος.</p>'}
    </div>`;
  const back = () => { UI.sub = null; render(); };
  $('#back').onclick = back;
  const cancel = $('#cancel'); if (cancel) cancel.onclick = back;
  $$('select[data-g]').forEach(x => x.onchange = () => { G[+x.dataset.g].secs[+x.dataset.j].guess = x.value; });
  const ok = $('#ok');
  if (ok) ok.onclick = async () => {
    const picks = $$('.ag').filter(x => x.checked).map(x => G[+x.value]);
    if (!picks.length) return toast('Δεν διαλέξατε μάθημα.', 'err');
    let made = 0; const noSec = [];
    for (const g of picks) {
      const secs = [...new Set(g.secs.map(s => s.guess).filter(Boolean))];
      if (!secs.length) { noSec.push(g.title); continue; }
      S.courses.push({ id: uid(), title: g.title, secs, col: null, code: g.code });
      made++;
    }
    if (made) await persist();
    if (noSec.length) {   // μένουμε εδώ: όσα δεν έχουν τμήμα θέλουν επιλογή
      for (const g of G) if (picks.includes(g) && !noSec.includes(g.title)) g.exists = true;
      UI.sub.msg = (made ? `Δημιουργήθηκαν ${made} μαθήματα. ` : '') + `Διαλέξτε τμήμα για: ${noSec.join(', ')}.`;
      render(); return;
    }
    UI.sub = null;
    toast(`Δημιουργήθηκαν ${made} μαθήματα — τα βλέπετε στο «2. Τα μαθήματά μου».`);
    render();
  };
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
        ${isDirection(S) ? '<p class="small">Λειτουργία Διεύθυνσης: <b>ενεργή</b> (Διευθυντής/Υποδιευθυντής στην Πύλη) — έκδοση αποφάσεων αδειών στις «Άδειες».</p>' : ''}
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
      <h2>Κωδικός</h2>
      <p class="small">Η εφαρμογή ανοίγει με το <b>όνομα χρήστη και τον κωδικό της Πύλης</b>. Ο κωδικός αλλάζει από την καρτέλα «🏫 Πύλη» → «Ο λογαριασμός μου»· την επόμενη φορά γράψτε τον νέο και, μία φορά, τον προηγούμενο.</p>
    </div>
    <div class="card">
      <h2>Για τον καταχωρητή</h2>
      <p class="small">Ο καταχωρητής ενώνει τα αρχεία βαθμολογίας όλων των καθηγητών μιας τάξης σε ένα, για το myschool: <a href="merge.html">Συγχώνευση βαθμολογιών →</a></p>
    </div>
    ${regCardHtml(S)}
    <div class="card">
      <h2>Αντίγραφο ασφαλείας / μεταφορά</h2>
      <p class="small">Το αρχείο είναι κρυπτογραφημένο με τον κωδικό σας. Με αυτό μεταφέρετε τα δεδομένα από το κινητό στον υπολογιστή (ή αντίστροφα) και τα προστατεύετε αν χαθεί η συσκευή.</p>
      <p class="row"><button class="primary" id="exp">⬇ Εξαγωγή αντιγράφου</button><button id="imp">⬆ Επαναφορά από αντίγραφο</button></p>
      <p class="muted small">Η επαναφορά <b>αντικαθιστά</b> τα δεδομένα αυτής της συσκευής.</p>
    </div>
    <div class="card">
      <h2>Συσκευή</h2>
      <p class="small">Τμήματα: ${S.sections.length} · Μαθητές: ${S.students.length} · Μαθήματα: ${S.courses.length} · Ώρες: ${S.lessons.length} · Διαγωνίσματα: ${S.tests.length}</p>
      <p class="muted small" id="appVer"></p>
      <p><button class="danger" id="wipe">Διαγραφή όλων των δεδομένων από τη συσκευή</button></p>
    </div>`;
  if (window.caches) caches.keys().then(k => { const v = k.filter(x => /^v\d/.test(x)).sort().pop(); if (v && $('#appVer')) $('#appVer').textContent = 'Έκδοση εφαρμογής: ' + v + ' · ενημερώνεται αυτόματα'; }).catch(() => {});
  bindSettingsCard(S, persist, toToday => { if (toToday) UI.view = 'today'; render(); }, async p => { await store.setPassword(p); wrapsChanged(); });
  fillRegCard({ S, persist });
  $('#st').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const m = String(f.get('endA')).match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!m) return toast('Ημερομηνία σε μορφή ΗΗ/Μ, π.χ. 20/1.', 'err');
    S.teacher.name = String(f.get('name')).trim();
    S.settings.school = String(f.get('school')).trim();
    S.settings.endA = `${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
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
  if ($('#pw')) $('#pw').onsubmit = async e => {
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
      for (const am of l.absent) {
        const rm = (l.removed || []).includes(am), k = am + '|' + l.date + '|' + (rm ? 1 : ''), v = agg.get(k) || { n: 0, j: 0 };
        v.n++; if (!rm && l.exc?.[am]) v.j++;   // «Είναι με…» επιβεβαιωμένο ή συνάντηση στη Διεύθυνση: δικαιολογημένη
        agg.set(k, v);
      }
    }
    if (!agg.size) return toast('Δεν υπάρχουν απουσίες σε αυτό το διάστημα.', 'warn');
    const rows = [...agg].map(([k, v]) => { const [am, date, cause] = k.split('|'); const st = S.students.find(s => s.am === am) || { surname: '', first: '' };
      return { am, surname: st.surname, first: st.first, date, count: v.n, just: v.j, cause }; })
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
      <p class="muted small">Στη δεύτερη συσκευή: ανοίξτε την εφαρμογή και μπείτε με τα στοιχεία της Πύλης· τα δεδομένα έρχονται μόνα τους.</p>`;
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
/* Αυτόματη ενημέρωση: έλεγχος για νέα έκδοση όταν ανοίγει ή ξαναεμφανίζεται η εφαρμογή και κάθε 30 λεπτά.
 * Η νέα έκδοση φορτώνεται αμέσως αν η εφαρμογή είναι κλειδωμένη· αν είναι ανοιχτή, στο επόμενο κλείδωμα ή με το κουμπί «Ενημέρωση». */
let updateReady = null;
function showUpdateBar() {
  if (document.querySelector('.upd')) return;
  const b = document.createElement('div');
  b.className = 'upd'; b.setAttribute('role', 'status');
  b.innerHTML = '<span>Υπάρχει νέα έκδοση της εφαρμογής.</span><button class="primary">Ενημέρωση</button>';
  b.querySelector('button').onclick = async () => { try { if (cloudOn(S) && cloudPending()) await syncNow(); } catch { /* συνεχίζουμε */ } updateReady?.(); };
  document.body.append(b);
}
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.register('sw.js').then(reg => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 30 * 60 * 1000);
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;            // πρώτη εγκατάσταση: τίποτα
    updateReady = () => { if (reloading) return; reloading = true; location.reload(); };
    if (!store.isOpen()) return updateReady();          // κλειδωμένη: φορτώνει αμέσως τη νέα έκδοση
    showUpdateBar();
  });
}
let hiddenAt = 0;   // κλείδωμα αν η εφαρμογή μείνει στο παρασκήνιο πάνω από 10 λεπτά
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (store.isOpen() && Date.now() - hiddenAt > 10 * 60 * 1000) lock();
  else if (store.isOpen() && S && UI.view === 'today') autoSync(S, persist).then(ch => { if (ch && UI.view === 'today' && store.isOpen()) render(); });   // π.χ. νέα αλλαγή ημέρας
});
render();
