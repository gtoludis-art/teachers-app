// Βοηθητικά: μορφοποίηση, ημερομηνίες, βαθμοί.

export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 10);

// ονόματα μαθητών: κεφαλαία χωρίς τόνους (όπως στο myschool)
export const upper = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
export const fullName = s => `${s.surname} ${s.first}`;
export const byName = (a, b) => fullName(a).localeCompare(fullName(b), 'el');
// Κλειδί μαθητή για την Πύλη («Είναι με…», «Συνάντηση στη Διεύθυνση»): SHA-256 του ονοματεπωνύμου.
// Ο server δεν βλέπει ποτέ το όνομα· ταιριάζει μόνο κλειδιά που υπολογίζει κάθε συσκευή από τους δικούς της μαθητές.
const KEYC = new Map();
export async function stKey(surname, first) {
  const n = 'pyli-st|' + upper(surname).replace(/[^Α-ΩA-Z]/g, '') + '|' + upper(first).replace(/[^Α-ΩA-Z]/g, '');
  if (!KEYC.has(n)) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(n));
    KEYC.set(n, [...new Uint8Array(b)].slice(0, 16).map(x => x.toString(16).padStart(2, '0')).join(''));
  }
  return KEYC.get(n);
}
export const nmShort = s => `${upper(s.surname).slice(0, 1)}. ${s.first}`;   // «Π. Κώστας»

export const today = () => new Date().toLocaleDateString('sv-SE');           // ΕΕΕΕ-ΜΜ-ΗΗ, τοπική ώρα
export const fmtDate = d => d ? d.split('-').reverse().join('/') : '';        // ΗΗ/ΜΜ/ΕΕΕΕ
export const fmtDateShort = d => { const [y, m, dd] = d.split('-'); return `${dd}/${m}/${y.slice(2)}`; };  // ΗΗ/ΜΜ/ΕΕ
const DAYS = ['Κυριακή', 'Δευτέρα', 'Τρίτη', 'Τετάρτη', 'Πέμπτη', 'Παρασκευή', 'Σάββατο'];
export const dayName = d => DAYS[new Date(d + 'T12:00').getDay()];

// σχολικό έτος & τετράμηνα: Α΄ από 1/9 έως την ημερομηνία λήξης (ρύθμιση, προεπιλογή 20/1), Β΄ μετά
export function periodOf(date, s) {
  const [y, m] = date.split('-').map(Number);
  const startYear = m >= 9 ? y : y - 1;
  const endA = `${startYear + 1}-${s.settings.endA}`;
  return date <= endA ? 'A' : 'B';
}
export const PERIODS = { A: 'Α΄ τετράμηνο', B: 'Β΄ τετράμηνο' };

const WORDS = ['Μηδέν', 'Ένα', 'Δύο', 'Τρία', 'Τέσσερα', 'Πέντε', 'Έξι', 'Επτά', 'Οκτώ', 'Εννέα', 'Δέκα',
  'Έντεκα', 'Δώδεκα', 'Δεκατρία', 'Δεκατέσσερα', 'Δεκαπέντε', 'Δεκαέξι', 'Δεκαεπτά', 'Δεκαοκτώ', 'Δεκαεννέα', 'Είκοσι'];
export const inWords = n => (Number.isInteger(n) && n >= 0 && n <= 20) ? WORDS[n] : '';

export const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
export const fmt1 = x => x == null ? '—' : (Math.round(x * 10) / 10).toLocaleString('el-GR');

export function toast(msg, kind = 'ok') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 3500);
}

export function download(name, data, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

export function pickFile(accept) {
  return new Promise(res => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept;
    inp.onchange = () => res(inp.files[0] || null);
    inp.click();
  });
}
