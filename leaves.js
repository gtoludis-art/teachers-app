// Άδειες: κατάλογος τύπων, αργίες/εργάσιμες, κείμενο αίτησης, αποφάσεις, κλίση ονομάτων.
// Μεταφορά από την Πύλη (inc/leaves.php, inc/leaves_decisions.php). Όλα μένουν στη συσκευή.

let CAT = null, DEC = null;
export async function loadData() {
  if (!CAT) {
    const [a, b] = await Promise.all([fetch('data/leaves_catalog.json').then(r => r.json()), fetch('data/leaves_decisions.json').then(r => r.json())]);
    CAT = a; DEC = b;
  }
  return { cat: CAT, dec: DEC };
}
export const types = () => CAT.types;
export const typeById = id => CAT.types.find(t => t.id === id) || null;
export const typesFor = kind => CAT.types.filter(t => t.who.includes(kind));
export const decTemplates = () => DEC;
export const decTpl = key => DEC.find(t => t.key === key) || DEC.find(t => t.key === 'geniki');

export const DEFAULTS = {
  city: 'Κομοτηνή',
  toOwn: 'τη Διεύθυνση του 2ου ΕΠΑΛ Κομοτηνής',
  toSek: 'τη Διεύθυνση του 1ου ΣΕΚ Κομοτηνής',
  school: '2ο ΕΠΑΛ Κομοτηνής',
};
export const DEC_SETTINGS = {
  dec_header: 'ΕΛΛΗΝΙΚΗ ΔΗΜΟΚΡΑΤΙΑ\nΥΠΟΥΡΓΕΙΟ ΠΑΙΔΕΙΑΣ,\nΘΡΗΣΚΕΥΜΑΤΩΝ ΚΑΙ ΑΘΛΗΤΙΣΜΟΥ\nΠΕΡΙΦΕΡΕΙΑΚΗ Δ/ΝΣΗ Π/ΘΜΙΑΣ &\nΔ/ΘΜΙΑΣ ΕΚΠ/ΣΗΣ ΑΝΑΤΟΛΙΚΗΣ ΜΑΚΕΔΟΝΙΑΣ ΘΡΑΚΗΣ\nΔ/ΝΣΗ Β/ΘΜΙΑΣ ΕΚΠ/ΣΗΣ ΡΟΔΟΠΗΣ\n2ο ΕΠΑΛ Κομοτηνής',
  dec_school_gen: '2ου ΕΠΑΛ Κομοτηνής',
  dec_address: 'Μ. Ανδρόνικου και Γ. Παπανδρέου',
  dec_tk: '69132, Κομοτηνή',
  dec_info: '',
  dec_phone: '2531027158',
  dec_email: 'mail@2epal-komot.rod.sch.gr',
  dec_dir_title: 'Η Διευθύντρια',
  dec_dir_name: 'Δαργινίδου Λεμονιά',
  dec_cc: 'Π.Μ.\nΤμήμα Γ’ ΔΔΕ Ροδόπης',
};

/* ---------- ημερομηνίες ---------- */
const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const dmy = s => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '';
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const DAYNAMES = ['Κυριακή', 'Δευτέρα', 'Τρίτη', 'Τετάρτη', 'Πέμπτη', 'Παρασκευή', 'Σάββατο'];

/** Ορθόδοξο Πάσχα (Meeus, Ιουλιανό + 13 ημέρες) */
export function easter(y) {
  const a = y % 4, b = y % 7, c = y % 19;
  const d = (19 * c + 15) % 30, e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31), day = ((d + e + 114) % 31) + 1;
  return addDays(new Date(y, month - 1, day), 13);
}
const HCACHE = {};
/** Μη εργάσιμες ημέρες σχολείου ενός έτους: { 'ΕΕΕΕ-ΜΜ-ΗΗ': περιγραφή } (+ επιπλέον του χρήστη) */
export function holidays(y, extra = {}) {
  if (!HCACHE[y]) {
    const h = {}; const add = (d, l) => { h[d] ??= l; };
    for (const [md, l] of Object.entries({ '01-01': 'Πρωτοχρονιά', '01-06': 'Θεοφάνεια', '01-30': 'Τριών Ιεραρχών', '03-25': '25η Μαρτίου', '05-01': 'Πρωτομαγιά', '08-15': 'Δεκαπενταύγουστος', '10-28': '28η Οκτωβρίου' })) add(`${y}-${md}`, l);
    for (let d = 24; d <= 31; d++) add(`${y}-12-${pad(d)}`, 'Διακοπές Χριστουγέννων');
    for (let d = 1; d <= 7; d++) add(`${y}-01-${pad(d)}`, 'Διακοπές Χριστουγέννων');
    const e = easter(y);
    add(ymd(addDays(e, -48)), 'Καθαρά Δευτέρα');
    for (let i = -6; i <= 7; i++) add(ymd(addDays(e, i)), 'Διακοπές Πάσχα');
    add(ymd(addDays(e, 50)), 'Αγίου Πνεύματος');
    HCACHE[y] = h;
  }
  const out = { ...HCACHE[y] };
  for (const [d, l] of Object.entries(extra || {})) if (d.startsWith(y + '-')) out[d] = l || 'Αργία';
  return out;
}
export const isWorkday = (d, extra) => d.getDay() !== 0 && d.getDay() !== 6 && !holidays(d.getFullYear(), extra)[ymd(d)];
export function countDays(from, to, unit, extra) {
  const a = parse(from), b = parse(to);
  if (b < a) return 0;
  if (unit === 'ημερ') return Math.round((b - a) / 864e5) + 1;
  let n = 0;
  for (let d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) if (isWorkday(d, extra)) n++;
  return n;
}
export function nextWorkday(s, extra) {
  let d = addDays(parse(s), 1);
  for (let i = 0; i < 60 && !isWorkday(d, extra); i++) d = addDays(d, 1);
  return ymd(d);
}
export function offDaysIn(from, to, extra) {
  const out = [];
  for (let d = parse(from); d <= parse(to); d.setDate(d.getDate() + 1)) {
    const l = holidays(d.getFullYear(), extra)[ymd(d)];
    if (l && d.getDay() % 6 !== 0) out.push(`${dmy(ymd(d))} ${l}`);
  }
  return out;
}

/* ---------- κείμενο αίτησης ---------- */
/** Αριθμός σε λέξεις, γενική θηλυκού: 1 → μίας, 3 → τριών */
export function numGen(n) {
  const u = [, 'μίας', 'δύο', 'τριών', 'τεσσάρων', 'πέντε', 'έξι', 'επτά', 'οκτώ', 'εννέα', 'δέκα', 'έντεκα', 'δώδεκα', 'δεκατριών', 'δεκατεσσάρων', 'δεκαπέντε', 'δεκαέξι', 'δεκαεπτά', 'δεκαοκτώ', 'δεκαεννέα'];
  const t = [, , 'είκοσι', 'τριάντα', 'σαράντα', 'πενήντα', 'εξήντα', 'εβδομήντα', 'ογδόντα', 'ενενήντα'];
  if (n >= 1 && n < 20) return u[n];
  if (n >= 20 && n < 100) return t[Math.floor(n / 10)] + (n % 10 ? ' ' + u[n % 10] : '');
  return String(n);
}
export function body(type, phrase, from, to, days, ret, extra) {
  const f = dmy(from), t = dmy(to);
  let s;
  if ((type.mode || 'days') === 'range') s = `Παρακαλώ, να μου χορηγήσετε ${phrase} για το χρονικό διάστημα από ${f} έως ${t}.`;
  else {
    const dur = days === 1 ? 'μίας (1) ημέρας' : `${numGen(days)} (${days}) ημερών`;
    s = `Παρακαλώ, να μου χορηγήσετε ${phrase} διάρκειας ${dur} από ${f}` + (days > 1 && to !== from ? ` έως ${t}` : '') + '.';
    if (ret) s += ` Ημέρα επιστροφής στην εργασία ${dmy(ret)}.`;
  }
  extra = (extra || '').trim();
  if (extra) s += ' ' + (/[.!;]$/.test(extra) ? extra : extra + '.');
  return s;
}

/** Περίοδος ορίου: ημερολογιακό ή σχολικό έτος */
export function period(type, ref) {
  const y = +ref.slice(0, 4), m = +ref.slice(5, 7);
  if (type.period === 'school_year') { const s = m >= 9 ? y : y - 1; return [`${s}-09-01`, `${s + 1}-08-31`, `σχολικό έτος ${s}-${String(s + 1).slice(2)}`]; }
  return [`${y}-01-01`, `${y}-12-31`, `έτος ${y}`];
}
/** Ημέρες ίδιου τύπου στην περίοδο (οι 8 βραχυχρόνιες αναρρωτικές περιλαμβάνουν τις 2 με Υ.Δ.) */
export function usedDays(requests, type, ref, excludeId) {
  const ids = type.id === 'anarr_iatr_m' ? ['anarr_iatr_m', 'anarr_yd'] : [type.id];
  const [a, b] = period(type, ref);
  return requests.filter(r => r.id !== excludeId && ids.includes(r.type) && r.from >= a && r.from <= b).reduce((s, r) => s + (+r.days || 0), 0);
}

/* ---------- κλίση ονομάτων (γενική / αιτιατική) ---------- */
const isUp = w => w.toLocaleUpperCase('el') === w;
function syll(w) {
  const re = /ου|ού|αι|αί|ει|εί|οι|οί|αυ|αύ|ευ|εύ|[αεηιουωάέήίόύώϊϋΐΰ]/g; const out = []; let m;
  const lw = w.toLocaleLowerCase('el');
  while ((m = re.exec(lw))) out.push([m.index, m[0].length]);
  return out;
}
/** Αν ο τόνος είναι στην προπαραλήγουσα, πάει στην παραλήγουσα (Γεώργιος → Γεωργίου) */
function accentPenult(w) {
  const acc = { 'ά': 'α', 'έ': 'ε', 'ή': 'η', 'ί': 'ι', 'ό': 'ο', 'ύ': 'υ', 'ώ': 'ω' };
  const tone = { 'α': 'ά', 'ε': 'έ', 'η': 'ή', 'ι': 'ί', 'ο': 'ό', 'υ': 'ύ', 'ω': 'ώ' };
  const s = syll(w), n = s.length;
  if (n < 3) return w;
  let pos = null;
  s.forEach(([o, l], i) => { if (/[άέήίόύώ]/.test(w.substr(o, l))) pos = i; });
  if (pos !== n - 3) return w;
  const ch = [...w];
  for (let k = s[pos][0]; k < s[pos][0] + s[pos][1]; k++) ch[k] = acc[ch[k]] || ch[k];
  const last = s[n - 2][0] + s[n - 2][1] - 1;   // στα δίψηφα ο τόνος πάει στο δεύτερο γράμμα
  ch[last] = tone[ch[last]] || ch[last];
  return ch.join('');
}
function declWord(w, cas, fem, isSurname) {
  if (!w) return w;
  const up = isUp(w);
  const end = suf => w.toLocaleLowerCase('el').endsWith(suf);
  const cut = (n, add) => w.slice(0, w.length - n) + (up ? add.toLocaleUpperCase('el') : add);
  if (fem) {
    if (isSurname || cas === 'acc') return w;     // τα γυναικεία επώνυμα δεν κλίνονται
    for (const [s, a] of [['α', 'ας'], ['ά', 'άς'], ['η', 'ης'], ['ή', 'ής']]) if (end(s)) return cut(1, a);
    return w;
  }
  const map = cas === 'gen'
    ? { 'ης': 'η', 'ής': 'ή', 'ος': 'ου', 'ός': 'ού', 'ας': 'α', 'άς': 'ά', 'ες': 'ε', 'ούς': 'ού' }
    : { 'ης': 'η', 'ής': 'ή', 'ος': 'ο', 'ός': 'ό', 'ας': 'α', 'άς': 'ά', 'ες': 'ε', 'ούς': 'ού' };
  for (const s of ['ούς', 'ης', 'ής', 'ος', 'ός', 'ας', 'άς', 'ες']) if (end(s)) {
    let out = cut(s.length, map[s]);
    if (cas === 'gen' && s === 'ος' && !isSurname && !up) out = accentPenult(out);
    return out;
  }
  return w;
}
export function declName(surname, first, fem, cas) {
  const f = (s, sur) => s.split('-').map(p => declWord(p, cas, fem, sur)).join('-');
  return `${f((surname || '').trim(), true)} ${(first || '').trim().split(/\s+/).map(p => f(p, false)).join(' ')}`.trim();
}
/** «ΤΟΛΟΥΔΗΣ» → «Τολουδης» (όταν ο καθηγητής δεν έγραψε το όνομα με πεζά) */
export const proper = s => (s || '').trim().replace(/[^\s-]+/g, m => { let w = m.toLocaleLowerCase('el').replace(/σ$/, 'ς'); return w.charAt(0).toLocaleUpperCase('el') + w.slice(1); });
export const hasLower = s => !!s && s.toLocaleUpperCase('el') !== s;

/* ---------- αποφάσεις ---------- */
export const kindOf = rel => /αναπλ|ωρομ/i.test(rel || '') ? 'A' : 'M';
export function defaultTpl(typeId, kind) {
  if (typeId === 'kairos' && kind === 'A') return 'anypaitio_a';
  const t = DEC.find(x => x.types.includes(typeId) && typeId !== 'kairos');
  return t ? t.key : 'geniki';
}
/** Γραμμές συνόλων κάτω από την υπογραφή (τις τιμές τις δίνει η Διεύθυνση από το myschool) */
export function footerSpec(r, type, hint = () => null) {
  const y = r.from.slice(0, 4), A = r.kind === 'A';
  switch (type) {
    case 'anarr_m': return { lines: [`Σύνολο ημερών αναρρωτικής άδειας του τρέχοντος (${y}) ημερολογιακού έτους βάσει ιατρικής γνωμάτευσης: {total} εκ των οποίων βάσει γνωμάτευσης Ιδιώτη ιατρού: {private}`, 'Ημέρες αναρρωτικής με Υ/Δ: {yd}'],
      fields: { total: 'Σύνολο ημερών αναρρωτικής με ιατρική γνωμάτευση', private: 'εκ των οποίων ιδιώτη ιατρού', yd: 'Ημέρες αναρρωτικής με Υ/Δ' }, hints: { total: hint(['anarr_iatr_m']), yd: hint(['anarr_yd']) } };
    case 'anarr_a': return { lines: ['Σύνολο αναρρωτικών αδειών με ιατρική γνωμάτευση μέχρι σήμερα: {total}', 'Σύνολο αναρρωτικών αδειών με ΥΔ μέχρι σήμερα: {yd}'],
      fields: { total: 'Σύνολο αναρρωτικών με ιατρική γνωμάτευση', yd: 'Σύνολο αναρρωτικών με Υ/Δ' }, hints: { total: hint(['anarr_iatr_a', 'anarr_efka_a']) } };
    case 'aimo': return { lines: [`Σύνολο ημερών αιμοδοτικής άδειας του τρέχοντος (${y}) ημερολογιακού έτους: {total}`],
      fields: { total: 'Σύνολο ημερών αιμοδοτικής άδειας' }, hints: { total: hint(['aimodosia_m', 'aimodosia_a']) } };
    case 'teknou': return { lines: [`Σύνολο αδειών ασθένειας τέκνου (${y}): {total}`],
      fields: { total: 'Σύνολο αδειών ασθένειας τέκνου' }, hints: { total: hint(['asth_teknou_m', 'asth_teknou_a']) } };
    case 'nosima': { const x = hint(['nosima_m', 'nosima_a']); return { lines: ['Σύνολο ημερών ειδικής αδείας νοσήματος μέχρι σήμερα: {total}', 'Υπόλοιπο ειδικής αδείας έτους: {rest}'],
      fields: { total: 'Σύνολο ημερών ειδικής άδειας νοσήματος', rest: 'Υπόλοιπο ειδικής άδειας έτους' }, hints: { total: x, rest: x == null ? null : Math.max(0, 22 - x) } }; }
    case 'kanoniki': { const x = hint(['kanoniki_m', 'kanoniki_a']); return { lines: ['Σύνολο κανονικών αδειών μέχρι σήμερα: {total}', 'Υπόλοιπο κανονικών αδειών έτους: {rest}'],
      fields: { total: 'Σύνολο κανονικών αδειών μέχρι σήμερα', rest: 'Υπόλοιπο κανονικών αδειών έτους' }, hints: { total: x, rest: x == null ? null : Math.max(0, (A ? 7 : 10) - x) } }; }
    case 'thanatos': { const n = A ? 2 : 3; return { lines: [`Η άδεια ${n} εργάσιμων ημερών δίδεται συνεχόμενα με το γεγονός.`,
      'Συγγενείς έως και β΄ βαθμού θεωρούνται οι γονείς, τα τέκνα, τα αδέλφια, τα εγγόνια και οι πάπποι, τόσο οι εξ αίματος όσο και οι εξ αγχιστείας.'], fields: {}, hints: {} }; }
  }
  return { lines: [], fields: {}, hints: {} };
}
export const footerLines = dec => (dec.footer_fmt || []).map(l => l.replace(/\{(\w+)\}/g, (m, k) => dec.counts?.[k] ?? m));

/**
 * Προτεινόμενα πεδία απόφασης για μια αίτηση r = { surname, first, father, gender, kind, klados, type, title, phrase, from, to, days, submitted }
 */
export function buildDecision(r, tplKey, set, hint) {
  const t = decTpl(tplKey);
  const fem = r.gender === 'F';
  const nm = { s: hasLower(r.surname) ? r.surname : proper(r.surname), f: hasLower(r.first) ? r.first : proper(r.first), p: hasLower(r.father) ? r.father : proper(r.father) };
  const acc = declName(nm.s, nm.f, fem, 'acc'), gen = declName(nm.s, nm.f, fem, 'gen');
  const pat = nm.p ? ' του ' + declName('', nm.p, false, 'gen') : '';
  const tou = fem ? 'της' : 'του';
  const klados = (r.klados || '').split(' ')[0] || '';
  const days = +r.days || 0, f = dmy(r.from), to = dmy(r.to);
  let grant = t.grant;
  if (!grant) { const ty = typeById(r.type); grant = ty && ty.phrase ? ty.phrase : (r.phrase || (r.title || '').charAt(0).toLocaleLowerCase('el') + (r.title || '').slice(1)); }
  let dur;
  if (days < 1) dur = `για το διάστημα από ${f} έως ${to}`;
  else if (days === 1) dur = t.one === 'tin' ? `την ${f}` : `μίας (1) ημέρας, για τις ${f}`;
  else if (t.many === 'diast') dur = `${days} ημερών, για το διάστημα από ${f} μέχρι ${to}`;
  else dur = `${numGen(days)} (${days}) ημερών, από τις ${f} έως τις ${to}`;
  const suffix = t.suffix.replace('{tou}', tou);
  const text = `Χορηγούμε ${fem ? 'στην' : 'στον'} ${acc}${pat}, εκπαιδευτικό κλάδου ${klados} του ${set.dec_school_gen}, ${t.pre}${grant} ${dur}${suffix}.`;
  const cons = [...t.considerations];
  if (t.cert) cons.push('Την από ………. με αριθμ. πρωτ. ……… βεβαίωση από τον αρμόδιο φορέα.');
  const spec = footerSpec(r, t.footer, hint);
  const cc = [acc, ...set.dec_cc.split('\n').map(x => x.trim()).filter(Boolean)];
  return { tpl: t.key, date: ymd(new Date()), subject: t.subject, considerations: cons, name_gen: gen, tou, req: t.req ?? ' που συνοδεύεται από τα απαραίτητα δικαιολογητικά',
    body: text, footer_type: t.footer, footer_fmt: spec.lines, counts: {}, cc, autoName: !hasLower(r.surname) || !hasLower(r.first) };
}
export const requestLine = (r, dec, protocol) =>
  `Την από ${dmy(r.submitted)} με αριθμ. πρωτ. ${(protocol || '').trim() || '……'} αίτηση ${dec.tou || 'του'} ${dec.name_gen || ''}${(dec.req ?? ' που συνοδεύεται από τα απαραίτητα δικαιολογητικά').replace(/\.$/, '')}.`;

/* ---------- QR της αίτησης: τα στοιχεία που χρειάζεται η απόφαση ---------- */
const b64u = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
const QK = ['surname', 'first', 'father', 'gender', 'kind', 'klados', 'type', 'title', 'phrase', 'from', 'to', 'days', 'submitted', 'toText'];
export async function encodeQR(r) {
  const json = JSON.stringify(QK.map(k => r[k] ?? ''));
  const raw = new TextEncoder().encode(json);
  if (window.CompressionStream) return 'PL1Z:' + b64u(await pipe(raw, new CompressionStream('deflate-raw')));
  return 'PL1J:' + b64u(raw);
}
export async function decodeQR(text) {
  const m = /^PL1([ZJ]):(.+)$/.exec((text || '').trim());
  if (!m) throw new Error('Ο κωδικός QR δεν είναι αίτηση άδειας της Πύλης.');
  let raw = unb64u(m[2]);
  if (m[1] === 'Z') raw = await pipe(raw, new DecompressionStream('deflate-raw'));
  const a = JSON.parse(new TextDecoder().decode(raw));
  return Object.fromEntries(QK.map((k, i) => [k, a[i]]));
}
