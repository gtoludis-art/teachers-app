import { ic } from './icons.js';
// Σύνδεση με την Πύλη (2epalkomotini-portal.gr).
// Από την Πύλη έρχονται ΜΟΝΟ στοιχεία του σχολείου: πρόγραμμα, εφημερίες, ανακοινώσεις, διαγωνίσματα.
// Προς την Πύλη δεν στέλνεται τίποτα για μαθητές σε αναγνώσιμη μορφή (μόνο η κρυπτογραφημένη θυρίδα συγχρονισμού). Το token φυλάγεται κρυπτογραφημένο μαζί με τα υπόλοιπα δεδομένα.
import { $, $$, h, upper, today, fmtDate, dayName, toast, stKey, fullName } from './util.js';

export const PORTAL = 'https://2epalkomotini-portal.gr';
const API = PORTAL + '/api/app.php';
const STALE_MS = 10 * 60 * 1000;   // αυτόματη ενημέρωση αν πέρασαν πάνω από 10 λεπτά (π.χ. για αλλαγές ημέρας)

export const portalOf = S => (S.portal ||= { token: '', user: null, data: null, syncedAt: '', map: {} });
export const connected = S => !!portalOf(S).token;

async function call(a, { method = 'GET', body, token } = {}) {
  let r;
  try {
    r = await fetch(`${API}?a=${a}`, {
      method, cache: 'no-store', credentials: 'omit',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'X-Pyli-Token': token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw Object.assign(new Error('Δεν υπάρχει σύνδεση με την Πύλη (internet ή διεύθυνση).'), { offline: true }); }
  let j = null;
  try { j = await r.json(); } catch { /* όχι JSON */ }
  if (!r.ok || !j) throw Object.assign(new Error(j?.message || `Η Πύλη απάντησε με σφάλμα (${r.status}).`), { code: j?.error, status: r.status });
  return j;
}

const device = () => {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Άλλο';
  return `Εφαρμογή · ${os}`;
};

/** Γενική κλήση στο API της Πύλης με το κλειδί σύνδεσης (π.χ. για το Coffee corner) */
export const portalApi = (S, a, opts = {}) => call(a, { ...opts, token: portalOf(S).token });

/** Σύνδεση στην Πύλη χωρίς δεδομένα συσκευής (και για νέα συσκευή πριν υπάρξουν δεδομένα). Επιστρέφει {token, user} ή null. */
export async function portalLogin(username, password, askCode) {
  let j = await call('login', { method: 'POST', body: { username, password, device: device() } });
  if (j.mfa) {
    const code = await askCode();
    if (!code) return null;
    j = await call('mfa', { method: 'POST', body: { ticket: j.ticket, code, device: device() } });
  }
  return { token: j.token, user: j.user };
}

/** Σύνδεση: όνομα χρήστη/κωδικός της Πύλης (+ 6ψήφιος για τη Διεύθυνση). Επιστρέφει true αν συνδέθηκε. */
export async function login(S, persist, username, password, askCode) {
  const r = await portalLogin(username, password, askCode);
  if (!r) return false;
  const P = portalOf(S);
  P.token = r.token; P.user = r.user;
  await sync(S, persist);
  return true;
}

/* ---------- κρυπτογραφημένη θυρίδα συγχρονισμού (βλ. cloud.js) ----------
 * Ο server κρατά ανά εκπαιδευτικό ένα κρυπτογραφημένο πακέτο και έναν αριθμό έκδοσης (rev).
 * Δεν έχει ποτέ το κλειδί· δεν μπορεί να διαβάσει τίποτα. */
export const vaultGet = token => call('vault', { token });                       // → { rev, data|null, updated_at, device }
export const vaultPut = (token, base_rev, data) =>                              // → { rev } ή 409 { error:'conflict', rev }
  call('vault', { method: 'POST', token, body: { base_rev, data, device: device() } });
/** Απάντηση σε αλλαγή ημέρας (Αποδέχομαι / Δεν μπορώ) */
export async function answerChange(S, persist, askId, yes) {
  const P = portalOf(S);
  const r = await call('change_answer', { method: 'POST', token: P.token, body: { ask: askId, yes } });
  await sync(S, persist);
  return r.message || '';
}
/* ---------- ειδοποιήσεις push ---------- */
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const u8 = b64 => { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)); return Uint8Array.from(s, c => c.charCodeAt(0)); };
async function swReg() { return 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration() : null; }

/** Κατάσταση: unsupported | ios-install | denied | off | on */
export async function pushState() {
  if (isIOS() && !standalone()) return 'ios-install';
  if (!('PushManager' in window) || !('Notification' in window) || !(await swReg())) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const sub = await (await swReg()).pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}
async function subscribe(token, force) {
  const reg = await swReg();
  const { key } = await call('push_key', { token });
  let sub = await reg.pushManager.getSubscription();
  if (sub && force) { await sub.unsubscribe(); sub = null; }
  if (!sub) {
    try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(key) }); }
    catch (e) { if (force) throw e; return subscribe(token, true); }   // π.χ. παλιά συνδρομή με άλλο κλειδί
  }
  await call('push_sub', { method: 'POST', token, body: { ...sub.toJSON(), device: device() } });
}
export async function pushEnable(S) {
  const P = portalOf(S);
  if (!P.token) throw new Error('Συνδεθείτε πρώτα με την Πύλη.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Δεν δόθηκε άδεια για ειδοποιήσεις. Μπορείτε να την αλλάξετε από τις ρυθμίσεις του browser.');
  await subscribe(P.token, false);
}
export async function pushDisable(S) {
  const sub = await (await swReg())?.pushManager.getSubscription();
  if (!sub) return;
  const P = portalOf(S);
  if (P.token) { try { await call('push_unsub', { method: 'POST', token: P.token, body: { endpoint: sub.endpoint } }); } catch { /* εκτός σύνδεσης */ } }
  await sub.unsubscribe();
}
export async function pushTest(S) { return (await call('push_test', { method: 'POST', token: portalOf(S).token, body: {} })).sent; }
/** Στο άνοιγμα: ξαναστέλνει σιωπηλά τη συνδρομή (οι browsers την αλλάζουν κάπου κάπου) */
export async function pushRefresh(S) {
  const P = portalOf(S);
  if (!P.token || !navigator.onLine || (await pushState()) !== 'on') return;
  try { await subscribe(P.token, false); } catch { /* θα ξαναδοκιμάσει */ }
}

export const vaultDelete = token => call('vault_delete', { method: 'POST', token, body: {} });

export async function logout(S, persist) {
  const P = portalOf(S);
  if (P.token) { try { await pushDisable(S); } catch { /* χωρίς σύνδεση */ } }
  if (P.token) { try { await call('logout', { method: 'POST', body: {}, token: P.token }); } catch { /* ήδη άκυρο ή εκτός σύνδεσης */ } }
  S.portal = { token: '', user: null, data: null, syncedAt: '', map: P.map || {} };
  await persist();
}

export async function sync(S, persist) {
  const P = portalOf(S);
  if (!P.token) return false;
  try {
    const d = await call('sync', { token: P.token });
    P.data = d; P.user = d.user; P.syncedAt = new Date().toISOString();
    await persist();
    return true;
  } catch (e) {
    if (e.status === 401) { P.token = ''; await persist(); }
    throw e;
  }
}

/** Σιωπηλός συγχρονισμός στο άνοιγμα (χωρίς μηνύματα αν δεν υπάρχει internet) */
export async function autoSync(S, persist) {
  const P = portalOf(S);
  if (!P.token || !navigator.onLine) return false;
  if (P.syncedAt && Date.now() - Date.parse(P.syncedAt) < STALE_MS && P.data?.days?.some(d => d.d === today())) return false;
  try { return await sync(S, persist); } catch { return false; }
}

/* ---------- αντιστοίχιση ωρών της Πύλης με τα μαθήματα της συσκευής ---------- */
const norm = s => upper(s).replace(/[^Α-ΩA-Z0-9]/g, '');
const secTokens = s => String(s || '').split(/[,/]/).map(x => norm(x)).filter(Boolean);

export function matchCourse(S, hr) {
  const P = portalOf(S);
  const key = norm(hr.subject) + '|' + norm(hr.secs);
  if (P.map?.[key] && S.courses.some(c => c.id === P.map[key])) return S.courses.find(c => c.id === P.map[key]);
  const subj = norm(hr.subject);
  const toks = secTokens(hr.secs);
  const secName = id => norm(S.sections.find(s => s.id === id)?.name || '');
  const scored = S.courses.map(c => {
    const names = c.secs.map(secName);
    const secHit = names.some(n => toks.some(t => n === t || n.startsWith(t) || t.startsWith(n)));
    const t = norm(c.title);
    const subjHit = t === subj || (t.length > 3 && (t.includes(subj) || subj.includes(t)));
    return { c, score: (subjHit ? 2 : 0) + (secHit ? 1 : 0) };
  }).filter(x => x.score >= 2).sort((a, b) => b.score - a.score);
  if (scored.length && (scored.length === 1 || scored[0].score > scored[1].score)) return scored[0].c;
  return null;
}
export const rememberMatch = (S, hr, courseId) => { portalOf(S).map[norm(hr.subject) + '|' + norm(hr.secs)] = courseId; };

/* ---------- καιρός (από την Πύλη· πηγή Open-Meteo) ---------- */
const WMO = [[0, '☀️', 'Αίθριος'], [1, '🌤', 'Κυρίως αίθριος'], [2, '⛅', 'Λίγα σύννεφα'], [3, '☁️', 'Συννεφιά'], [45, '🌫', 'Ομίχλη'], [48, '🌫', 'Παγωμένη ομίχλη'],
  [51, '🌦', 'Ψιχάλα'], [55, '🌧', 'Ψιχάλα'], [56, '🌧', 'Παγωμένη ψιχάλα'], [61, '🌦', 'Ασθενής βροχή'], [63, '🌧', 'Βροχή'], [65, '🌧', 'Ισχυρή βροχή'],
  [66, '🌧', 'Παγωμένη βροχή'], [71, '🌨', 'Ασθενής χιονόπτωση'], [73, '🌨', 'Χιονόπτωση'], [75, '❄️', 'Ισχυρή χιονόπτωση'], [77, '🌨', 'Χιονόνερο'],
  [80, '🌦', 'Μπόρες'], [82, '⛈', 'Ισχυρές μπόρες'], [85, '🌨', 'Χιονοπτώσεις'], [86, '❄️', 'Ισχυρές χιονοπτώσεις'], [95, '⛈', 'Καταιγίδα'], [99, '⛈', 'Καταιγίδα με χαλάζι']];
const wmo = c => { let r = WMO[0]; for (const x of WMO) if (c >= x[0]) r = x; return { icon: r[1], text: r[2] }; };
function wxAlerts(d) {
  const a = [];
  if (!d) return a;
  if (d.code >= 95) a.push('Καταιγίδα');
  if ((d.code >= 71 && d.code <= 77) || d.code >= 85 && d.code <= 86) a.push('Χιόνι');
  if (d.code === 56 || d.code === 57 || d.code === 66 || d.code === 67 || d.min <= -2) a.push('Πιθανός παγετός');
  if (d.wind >= 50) a.push(`Ισχυροί άνεμοι (${d.wind} km/h)`);
  return a;
}
function weatherCard(W, dayD) {
  if (!W?.days?.length) return '';
  const day = W.days.find(x => x.d === dayD);
  if (!day) return '';
  const isNow = dayD === today() && W.now;
  const w = wmo(isNow ? W.now.code : day.code);
  const hrs = (W.hours || []).filter(x => x.d === dayD);
  const al = wxAlerts(day);
  return `<div class="card wx">
    <div class="wx-main"><span class="wx-ic" aria-hidden="true">${w.icon}</span>
      <div>${isNow ? `<b class="wx-t">${W.now.t}°</b> <span class="muted small">αίσθηση ${W.now.feels}°</span><br>` : ''}
        <span>${h(w.text)} · ${day.min}° / ${day.max}°${day.pp ? ` · βροχή ${day.pp}%` : ''}</span>
        <div class="muted small">${h(W.place || '')}${day.wind ? ` · άνεμος έως ${day.wind} km/h` : ''}</div></div></div>
    ${hrs.length ? `<div class="wx-hrs">${hrs.map(x => `<span><small>${String(x.h).padStart(2, '0')}:00</small>${wmo(x.code).icon}<b>${x.t}°</b>${x.pp >= 20 ? `<small>${x.pp}%</small>` : ''}</span>`).join('')}</div>` : ''}
    ${al.length ? `<p class="warn small">⚠ ${h(al.join(' · '))}. Για κλείσιμο σχολείων αποφασίζουν οι αρμόδιες αρχές.</p>` : ''}
    <p class="muted tiny">Πρόγνωση: Open-Meteo · ${W.at ? new Date(W.at).toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit' }) : ''}</p>
  </div>`;
}

/* ---------- οθόνη «Σήμερα» ---------- */
const WD = d => dayName(d).slice(0, 3);

// σχολικός περίπατος όλου του σχολείου: τον δηλώνει η Διεύθυνση, συνήθως το πρωί της ίδιας ημέρας
function walkCard(P, D) {
  if (!P.user?.direction || !P.token) return '';
  const t = today(), walks = D?.walks || [], wd = new Date(t + 'T12:00').getDay();
  const others = walks.filter(d => d !== t);
  return `<div class="card"><h2>🚶 Σχολικός περίπατος</h2>
    ${walks.includes(t) ? `<p><b>Σήμερα: σχολικός περίπατος όλου του σχολείου.</b></p><p><button class="walkBtn" data-d="${t}" data-on="0">Ακύρωση περιπάτου</button></p>`
      : wd >= 1 && wd <= 5 ? `<p><button class="primary walkBtn" data-d="${t}" data-on="1">🚶 Σήμερα περίπατος</button></p>` : ''}
    ${others.map(d => `<p class="small">${h(dayName(d))} ${fmtDate(d).slice(0, 5)}: περίπατος · <button class="link walkBtn" data-d="${d}" data-on="0">ακύρωση</button></p>`).join('')}
    <details><summary class="small">Άλλη ημέρα</summary><p class="row"><input type="date" id="walkD" min="${t}"><button class="walkBtn" data-on="1" data-pick="1">Δήλωση</button></p></details>
    <p class="muted small">Η ημέρα γίνεται κλειστή (Υπόλοιπο ωρών, Ημερολόγιο διαγωνισμάτων, σελίδα μαθητών) και στέλνεται ειδοποίηση σε όλους. Όσοι έχουν διαγώνισμα εκείνη την ημέρα βλέπουν πρόταση νέας ημερομηνίας.</p></div>`;
}

export function viewToday(ctx) {
  const { S, persist, UI, openRoll, goSettings } = ctx;
  const P = portalOf(S);
  const D = P.data;
  if (!P.token && !D) {
    $('#main').innerHTML = `<div class="card">
      <h2>Σύνδεση με την Πύλη</h2>
      <p>Συνδέστε την εφαρμογή με τον λογαριασμό σας στην Πύλη για να βλέπετε εδώ <b>το πρόγραμμά σας</b>, τις εφημερίες, τις ανακοινώσεις και τα διαγωνίσματα, και να ανοίγετε τις απουσίες κάθε ώρας με ένα πάτημα.</p>
      <p class="muted small">Από την Πύλη έρχονται μόνο στοιχεία του σχολείου. Τα στοιχεία των μαθητών σας μένουν μόνο σε αυτή τη συσκευή.</p>
      <p><button class="primary" id="goConn">Σύνδεση →</button></p></div>`;
    $('#goConn').onclick = goSettings;
    return;
  }
  const days = (D?.days || []).filter(x => x);
  // Χωρίς επιλεγμένη ημέρα: σήμερα, ή —αν τελείωσε η τελευταία ώρα, είναι αργία ή δεν έχετε μάθημα— η επόμενη ημέρα με μαθήματα
  const t0 = today();
  let idx, rolled = false;
  if (UI.todayDate) idx = Math.max(0, days.findIndex(x => x.d >= UI.todayDate));
  else {
    const per = Object.fromEntries((D?.periods || []).map(p => [p.n, p]));
    const toMin = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
    const now = new Date(), nm = now.getHours() * 60 + now.getMinutes();
    const over = x => { if (x.d !== t0) return false; const e = (x.hours || []).map(hr => toMin(per[hr.hour]?.end)).filter(v => v !== null); return e.length > 0 && nm >= Math.max(...e); };
    idx = days.findIndex(x => x.d >= t0 && !x.closed && (x.hours || []).length && !over(x));
    if (idx < 0) idx = Math.max(0, days.findIndex(x => x.d >= t0));
    else rolled = days[idx].d !== t0 && days.some(x => x.d === t0 && !x.closed && (x.hours || []).length);
  }
  const day = days[idx] || null;
  const periods = Object.fromEntries((D?.periods || []).map(p => [p.n, p]));
  const isToday = day?.d === today();
  const title = !day ? '' : isToday ? 'Σήμερα' : day.d === addDays(today(), 1) ? 'Αύριο' : day.d === addDays(today(), -1) ? 'Χθες' : dayName(day.d);
  const done = hr => {
    const c = matchCourse(S, hr);
    if (!c) return null;
    return S.lessons.find(l => l.courseId === c.id && l.date === day.d && String(l.hour) === String(hr.hour)) || false;
  };
  const exWeek = (D?.exams || []).filter(e => day && sameWeek(e.d, day.d));
  const anns = D?.announcements || [];

  $('#main').innerHTML = `
    <div class="td-head">
      <button class="ghost" id="dPrev" ${idx <= 0 ? 'disabled' : ''} aria-label="Προηγούμενη ημέρα">‹</button>
      <div class="center"><b>${h(title)}</b><div class="muted small">${day ? `${dayName(day.d)} ${fmtDate(day.d)}` : 'Δεν υπάρχουν ημέρες'}</div></div>
      <button class="ghost" id="dNext" ${idx >= days.length - 1 ? 'disabled' : ''} aria-label="Επόμενη ημέρα">›</button>
    </div>
    ${rolled ? '<p class="muted small center">Οι σημερινές ώρες τελείωσαν· δείχνονται οι επόμενες. Με ‹ βλέπετε τις σημερινές.</p>' : ''}
    ${P.token ? '' : `<p class="warn small">Η σύνδεση με την Πύλη έληξε· δείχνονται τα τελευταία στοιχεία. <button class="link" id="reconn">Σύνδεση ξανά</button></p>`}
    ${(D?.asks || []).map(a => `<div class="card ask">
      <h2>Αλλαγή προγράμματος · ${h(dayName(a.d))} ${fmtDate(a.d).slice(0, 5)}</h2>
      <p class="small">Λόγω απουσίας συναδέλφου, μπορείτε να κάνετε:</p>
      <ul class="plain">${a.items.map(it => `<li><b>${h(it.secs)}</b> · ${h(it.subject)}: την <b>${it.to}η ώρα</b> αντί για την ${it.from}η</li>`).join('')}</ul>
      ${a.note ? `<p class="muted small">${h(a.note)}</p>` : ''}
      <p class="row"><button class="primary askY" data-id="${a.id}">Αποδέχομαι</button><button class="askN" data-id="${a.id}">Δεν μπορώ</button></p>
    </div>`).join('')}
    ${(D?.withAsks || []).length ? `<div class="card ask"><h2>Είναι μαζί σας;</h2>
      <p class="small">Συνάδελφοι σημείωσαν απόντες μαθητές που είναι μαζί σας. Αν ήταν, η απουσία τους δικαιολογείται.</p>
      <ul class="plain wasks">${D.withAsks.map(w => `<li>
        <b class="wnm" data-k="${h(w.k)}">${h(w.nm || 'Μαθητής')}</b> · ${h(w.secs)} · ${WD(w.d)} ${fmtDate(w.d).slice(0, 5)}, ${w.hour}η ώρα
        <span class="muted small">(${h(w.from)}${w.subject ? ', ' + h(w.subject) : ''})</span>
        <span class="row"><button class="primary wY" data-id="${w.id}">Ναι, ήταν μαζί μου</button><button class="wN" data-id="${w.id}">Όχι</button></span></li>`).join('')}</ul>
    </div>` : ''}
    ${P.user?.psych ? `<div class="card"><h2>Συναντήσεις μαθητών</h2>
      <p class="small">Δηλώστε από πριν τις συναντήσεις σας με μαθητές. Οι συνάδελφοι της ώρας βλέπουν μόνο «Συνάντηση στη Διεύθυνση».</p>
      <p><button class="primary" id="goMeet">Συναντήσεις →</button></p></div>` : ''}
    ${walkCard(P, D)}
    <div class="card">
      <h2>Οι ώρες μου</h2>
      ${!day ? '<p class="muted">—</p>' : day.closed ? `<p><b>${h(day.closed)}</b> · δεν γίνονται μαθήματα.</p>` : !day.hours.length ? '<p class="muted">Δεν έχετε μάθημα αυτή την ημέρα.</p>' : `
      <ul class="hours">${day.hours.map((hr, i) => {
        const p = periods[hr.hour]; const l = done(hr);
        return `<li>
          <span class="hn">${hr.hour}η<small>${p ? h(p.start) + '–' + h(p.end) : ''}</small></span>
          <span class="hs"><b>${h(hr.secs)}</b> · ${h(hr.subject)}${hr.room ? ` <span class="muted small">(${h(hr.room)})</span>` : ''}${hr.changed ? ` <span class="chip-warn">αλλαγή${hr.from ? ': αντί ' + hr.from + 'ης' : ''}</span>` : ''}</span>
          <span class="hbtns"><button class="${l ? '' : 'primary'} hb" data-hr="${i}">${l ? `✓ ${l.absent.length ? l.absent.length + ' απ.' : 'όλοι'}` : 'Απουσίες'}</button>${hr.k && (!P.syl || P.syl.tracks.some(t => t.rows.includes(hr.k))) ? `<button class="sylb" data-k="${h(hr.k)}" title="Διδαχθείσα ύλη">${ic('syl')} Ύλη</button>` : ''}</span>
        </li>`; }).join('')}</ul>`}
      ${day?.duty?.length ? `<p class="small">🛡 Εφημερία: ${day.duty.map(x => `${x.after === 0 ? 'πριν την 1η' : 'μετά την ' + x.after + 'η'} · <b>${h(x.pos)}</b>${x.extra ? ` <span class="chip-warn">έκτακτη${x.instead ? ', αντί ' + h(x.instead) : ''}</span>` : ''}`).join(' · ')}</p>` : ''}
    </div>
    ${day ? weatherCard(D?.weather, day.d) : ''}
    ${(D?.exmoved || []).length ? `<div class="card ask"><h2>Διαγωνίσματα · νέα ημερομηνία</h2>
      <p class="small">${D.exmoved.length === 1 ? 'Ένα διαγώνισμά σας χρειάζεται' : D.exmoved.length + ' διαγωνίσματά σας χρειάζονται'} νέα ημερομηνία (νέο ωρολόγιο ή κλειστή ημέρα): ${D.exmoved.map(m => h(m.secs) + ' ' + fmtDate(m.d).slice(0, 5)).join(', ')}.</p>
      <p><button class="primary" id="goExMv">Δείτε τις προτάσεις</button></p></div>` : ''}
    ${exWeek.length ? `<div class="card"><h2>Διαγωνίσματα της εβδομάδας <button class="link small" id="goExCal">όλο το ημερολόγιο →</button></h2><ul class="plain">${exWeek.map(e => `
      <li>${WD(e.d)} ${fmtDate(e.d).slice(0, 5)}${e.period ? ` · ${e.period}η` : ''} · <b>${h(e.secs)}</b> ${h(e.subject)} <span class="muted small">${e.kind === 'test' ? 'τεστ' : 'διαγώνισμα'}${e.note ? ' · ' + h(e.note) : ''}</span></li>`).join('')}</ul></div>` : ''}
    <div class="card"><h2>Ανακοινώσεις</h2>
      ${anns.length ? anns.map(a => `<div class="ann ${a.pinned ? 'pin' : ''}">${a.title ? `<b>${a.pinned ? '📌 ' : ''}${h(a.title)}</b><br>` : a.pinned ? '📌 ' : ''}<span class="pre">${h(a.body)}</span>
        <div class="muted small">${h(a.author)} · ${fmtDate(a.date)}${a.until ? ' · έως ' + fmtDate(a.until).slice(0, 5) : ''}</div></div>`).join('') : '<p class="muted">Καμία ανακοίνωση.</p>'}
    </div>
    <p class="muted small center">Πύλη: ${h(P.user?.name || '')}${P.syncedAt ? ` · ενημέρωση ${new Date(P.syncedAt).toLocaleString('el-GR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}
      ${P.token ? ' · <button class="link" id="resync">Ανανέωση</button>' : ''}</p>`;

  if ($('#goExMv')) $('#goExMv').onclick = () => document.querySelector('.tabs button[data-v="excal"]')?.click();
  if ($('#goExCal')) $('#goExCal').onclick = () => document.querySelector('.tabs button[data-v="excal"]')?.click();
  $('#dPrev').onclick = () => { UI.todayDate = days[idx - 1].d; viewToday(ctx); };
  $('#dNext').onclick = () => { UI.todayDate = days[idx + 1].d; viewToday(ctx); };
  $$('.sylb').forEach(b => b.onclick = () => ctx.openSyl?.(b.dataset.k, day.d));
  $$('.walkBtn').forEach(b => b.onclick = async () => {
    const d = b.dataset.pick ? $('#walkD').value : b.dataset.d, on = b.dataset.on === '1';
    if (!d) { $('#walkD')?.focus(); return; }
    const when = (d === today() ? 'σήμερα, ' : '') + dayName(d) + ' ' + fmtDate(d).slice(0, 5);
    if (!confirm(on ? `Σχολικός περίπατος όλου του σχολείου ${when};\n\nΗ ημέρα γίνεται κλειστή και στέλνεται ειδοποίηση σε όλους.` : `Ακύρωση του περιπάτου (${when});\n\nΤα μαθήματα γίνονται κανονικά και στέλνεται ειδοποίηση σε όλους.`)) return;
    b.disabled = true;
    try { const r = await call('walk', { method: 'POST', token: P.token, body: { d, on } }); toast(r.message); await sync(S, persist).catch(() => {}); }
    catch (e) { toast(e.message, 'err'); }
    viewToday(ctx);
  });
  if ($('#reconn')) $('#reconn').onclick = goSettings;
  if ($('#resync')) $('#resync').onclick = async () => {
    try { await sync(S, persist); toast('Ενημερώθηκε από την Πύλη.'); viewToday(ctx); } catch (e) { toast(e.message, 'err'); if (!portalOf(S).token) viewToday(ctx); }
  };
  const answer = yes => async e => {
    const b = e.currentTarget;
    if (!yes && !confirm('Δεν μπορείτε; Θα αναζητηθεί άλλη λύση.')) return;
    $$('.askY, .askN').forEach(x => { x.disabled = true; });
    try { toast(await answerChange(S, persist, Number(b.dataset.id), yes)); }
    catch (err) { toast(err.message, 'err'); }
    viewToday(ctx);
  };
  $$('.askY').forEach(b => b.onclick = answer(true));
  if ($('#goMeet')) $('#goMeet').onclick = () => ctx.openMeet?.();
  // «Είναι μαζί σας;»: ονοματεπώνυμο από τους μαθητές της συσκευής, αν τους έχετε
  if ($$('.wnm').length && S.students?.length) Promise.all(S.students.map(async s => [await stKey(s.surname, s.first), s])).then(ks => {
    const m = new Map(ks);
    $$('.wnm').forEach(e => { const s = m.get(e.dataset.k); if (s) e.textContent = fullName(s); });
  });
  const wAnswer = ok => async e => {
    const b = e.currentTarget;
    if (!ok && !confirm('Ο μαθητής ΔΕΝ ήταν μαζί σας; Ο/Η συνάδελφος θα ενημερωθεί και η απουσία μένει αδικαιολόγητη.')) return;
    $$('.wY, .wN').forEach(x => { x.disabled = true; });
    try { const r = await call('with_answer', { method: 'POST', token: P.token, body: { id: Number(b.dataset.id), ok } }); toast(r.message); await sync(S, persist).catch(() => {}); }
    catch (err) { toast(err.message, 'err'); }
    viewToday(ctx);
  };
  $$('.wY').forEach(b => b.onclick = wAnswer(true));
  $$('.wN').forEach(b => b.onclick = wAnswer(false));
  $$('.askN').forEach(b => b.onclick = answer(false));
  $$('.hb').forEach(b => b.onclick = () => {
    const hr = day.hours[Number(b.dataset.hr)];
    const c = matchCourse(S, hr);
    if (c) return openRoll(c.id, day.d, hr.hour);
    pickCourse(S, hr, async id => { rememberMatch(S, hr, id); await persist(); openRoll(id, day.d, hr.hour); });
  });
}

function pickCourse(S, hr, done) {
  const dlg = document.createElement('dialog');
  dlg.className = 'pick';
  dlg.innerHTML = `<form method="dialog">
    <h2>Ποιο μάθημα είναι;</h2>
    <p class="small">Η Πύλη λέει: <b>${h(hr.secs)}</b> · ${h(hr.subject)}. Διαλέξτε το αντίστοιχο μάθημα της συσκευής (θα το θυμάμαι).</p>
    ${S.courses.length ? `<div class="list">${S.courses.map(c => `<button value="${c.id}" class="wide">${h(c.title)} <span class="muted small">${h(c.secs.map(id => S.sections.find(s => s.id === id)?.name).join(', '))}</span></button>`).join('')}</div>`
      : '<p class="warn small">Δεν έχετε ορίσει μαθήματα. Πηγαίνετε στα «Τμήματα & μαθήματα».</p>'}
    <p><button value="" class="ghost">Άκυρο</button></p></form>`;
  document.body.append(dlg);
  dlg.addEventListener('close', () => { const v = dlg.returnValue; dlg.remove(); if (v) done(v); });
  dlg.showModal();
}

/* ---------- κάρτα στις Ρυθμίσεις ---------- */
export function settingsCard(S) {
  const P = portalOf(S);
  if (P.token) return `<div class="card" id="portalCard"><h2>Πύλη</h2>
    <p class="small"><span class="okc">✓ Συνδεδεμένη</span> ως <b>${h(P.user?.name || P.user?.username || '')}</b>${P.syncedAt ? ` · τελευταία ενημέρωση ${new Date(P.syncedAt).toLocaleString('el-GR')}` : ''}</p>
    <p class="row"><button id="pSync">Ανανέωση τώρα</button><button class="danger" id="pOut">Αποσύνδεση</button></p>
    <h3>Ειδοποιήσεις</h3><div id="pushBox" class="small">…</div>
    <p class="muted small">Από την Πύλη έρχονται πρόγραμμα, εφημερίες, ανακοινώσεις και διαγωνίσματα. Αν είναι ενεργός ο συγχρονισμός συσκευών, τα δεδομένα σας ανεβαίνουν μόνο κρυπτογραφημένα· η Πύλη δεν μπορεί να τα διαβάσει.</p></div>`;
  return `<div class="card" id="portalCard"><h2>Σύνδεση με την Πύλη</h2>
    <p class="small">Με τα στοιχεία που μπαίνετε στην <a href="${PORTAL}" target="_blank" rel="noopener">Πύλη</a>. Η σύνδεση κρατάει 60 ημέρες από την τελευταία χρήση· αν αλλάξετε κωδικό στην Πύλη, ζητείται ξανά.</p>
    <form id="pLogin">
      <label>Όνομα χρήστη <input name="u" required autocomplete="username" autocapitalize="none" spellcheck="false"></label>
      <label>Κωδικός Πύλης <input name="p" type="password" required autocomplete="current-password"></label>
      <button class="primary">Σύνδεση</button>
    </form>
    <p class="muted small">Ο κωδικός της Πύλης δεν αποθηκεύεται· κρατιέται μόνο ένα κλειδί σύνδεσης, κρυπτογραφημένο στη συσκευή.</p></div>`;
}
export function bindSettingsCard(S, persist, rerender, afterLogin) {
  if ($('#pLogin')) $('#pLogin').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), btn = $('button', e.target);
    btn.disabled = true; btn.textContent = 'Σύνδεση…';
    try {
      const ok = await login(S, persist, String(f.get('u')).trim(), String(f.get('p')),
        async () => (prompt('Ο 6ψήφιος κωδικός από την εφαρμογή επαλήθευσης (Google Authenticator κ.λπ.):') || '').replace(/\s/g, ''));
      if (ok) { if (afterLogin) await afterLogin(String(f.get('p'))); toast('Συνδέθηκε με την Πύλη.'); rerender(true); } else { btn.disabled = false; btn.textContent = 'Σύνδεση'; }
    } catch (err) { toast(err.message, 'err'); btn.disabled = false; btn.textContent = 'Σύνδεση'; }
  };
  if ($('#pushBox')) fillPush(S);
  if ($('#pSync')) $('#pSync').onclick = async () => { try { await sync(S, persist); toast('Ενημερώθηκε.'); rerender(); } catch (e) { toast(e.message, 'err'); rerender(); } };
  if ($('#pOut')) $('#pOut').onclick = async () => { if (!confirm('Αποσύνδεση της εφαρμογής από την Πύλη;')) return; await logout(S, persist); toast('Αποσυνδέθηκε.'); rerender(); };
}

async function fillPush(S) {
  const box = $('#pushBox'); if (!box) return;
  const st = await pushState();
  const msg = {
    'ios-install': 'Στο iPhone οι ειδοποιήσεις λειτουργούν μόνο αν η εφαρμογή είναι στην οθόνη Αφετηρίας: στο Safari πατήστε <b>Κοινοποίηση → «Προσθήκη στην οθόνη Αφετηρίας»</b> και ανοίξτε την από το εικονίδιο (χρειάζεται iOS 16.4 ή νεότερο).',
    unsupported: 'Αυτός ο browser δεν υποστηρίζει ειδοποιήσεις.',
    denied: 'Οι ειδοποιήσεις έχουν αποκλειστεί για την εφαρμογή. Ενεργοποιήστε τις από τις ρυθμίσεις του browser ή του κινητού και ξαναδοκιμάστε.',
  }[st];
  if (msg) { box.innerHTML = `<p>${msg}</p>`; return; }
  box.innerHTML = st === 'on'
    ? `<p><span class="okc">✓ Ενεργές σε αυτή τη συσκευή.</span> Ειδοποιείστε για αλλαγές προγράμματος που σας ζητούνται, έκτακτες εφημερίες${portalOf(S).user?.direction ? ' και απαντήσεις συναδέλφων' : ''}.</p>
       <label class="small" style="display:flex;gap:8px;align-items:flex-start;margin:6px 0"><input type="checkbox" id="dutyRem" style="width:auto;margin-top:3px" disabled> <span>🛡 <b>Υπενθύμιση εφημερίας</b>: 2΄ πριν χτυπήσει για διάλειμμα (πρωινή: 20΄ πριν την 1η ώρα)</span></label>
       <p class="row"><button id="pushTest">Δοκιμαστική ειδοποίηση</button><button id="pushOff">Απενεργοποίηση</button></p>`
    : `<p>Λάβετε ειδοποίηση στο κινητό όταν σας ζητείται αλλαγή ώρας, σας ανατίθεται έκτακτη εφημερία ή πλησιάζει η εφημερία σας, ακόμη κι αν η εφαρμογή είναι κλειστή. Το κείμενο φτάνει κρυπτογραφημένο και δεν περιέχει στοιχεία μαθητών.</p>
       <p><button class="primary" id="pushOn">Ενεργοποίηση ειδοποιήσεων</button></p>`;
  const run = (id, f) => { const b = $('#' + id); if (b) b.onclick = async () => { b.disabled = true; try { await f(); } catch (e) { toast(e.message, 'err'); } fillPush(S); }; };
  run('pushOn', async () => { await pushEnable(S); toast('Οι ειδοποιήσεις ενεργοποιήθηκαν.'); });
  run('pushOff', async () => { await pushDisable(S); toast('Οι ειδοποιήσεις απενεργοποιήθηκαν.'); });
  const dr = $('#dutyRem');
  if (dr) portalApi(S, 'duty_pref').then(j => { dr.checked = !!j.on; dr.disabled = false; }).catch(() => {});
  if (dr) dr.onchange = async () => { dr.disabled = true; try { const j = await portalApi(S, 'duty_pref', { method: 'POST', body: { on: dr.checked } }); dr.checked = !!j.on; toast(j.on ? 'Η υπενθύμιση εφημερίας ενεργοποιήθηκε.' : 'Η υπενθύμιση εφημερίας απενεργοποιήθηκε.'); } catch (e) { dr.checked = !dr.checked; toast(e.message, 'err'); } dr.disabled = false; };
  run('pushTest', async () => { const n = await pushTest(S); toast(n ? 'Στάλθηκε — θα εμφανιστεί σε λίγα δευτερόλεπτα.' : 'Δεν παραδόθηκε· απενεργοποιήστε και ενεργοποιήστε ξανά.', n ? 'ok' : 'warn'); });
}

/* ---------- ημερομηνίες ---------- */
function addDays(d, n) { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('sv-SE'); }
function monday(d) { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toLocaleDateString('sv-SE'); }
const sameWeek = (a, b) => monday(a) === monday(b);
