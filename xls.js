// Ανάγνωση/εγγραφή αρχείων του myschool (.xls) με τη SheetJS (vendor/xlsx.full.min.js, global XLSX).
// Όλα γίνονται μέσα στον browser· τα αρχεία δεν στέλνονται πουθενά.
import { upper, fmtDateShort } from './util.js';

const X = () => {
  if (!window.XLSX) throw new Error('Δεν φορτώθηκε η βιβλιοθήκη ανάγνωσης Excel.');
  return window.XLSX;
};
const norm = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const isNum = v => typeof v === 'number' && Number.isFinite(v);

async function readRows(file) {
  const wb = X().read(await file.arrayBuffer(), { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return { wb, ws, rows: X().utils.sheet_to_json(ws, { header: 1, defval: '', raw: true }) };
}

/**
 * Λίστα μαθητών του myschool («Γενικά στοιχεία μαθητών», rptList.xls): πολλά τμήματα σε ένα φύλλο.
 * Επιστρέφει [{ name, tax, students: [{ am, surname, first }] }]
 */
export async function parseStudentList(file) {
  const { rows } = await readRows(file);
  const out = [];
  let cur = null, cols = null, tax = '';
  for (const r of rows) {
    const c0 = norm(r[0]);
    if (/^Τμήμα\s*:?$/i.test(c0)) {
      const name = norm(r.slice(1).find(v => norm(v) !== ''));
      cur = { name, tax: '', students: [] };
      out.push(cur); cols = null;
      continue;
    }
    if (/^Τάξη/i.test(c0)) {
      tax = norm(r.slice(1).find(v => norm(v) !== ''));
      if (cur) cur.tax = tax;
      continue;
    }
    if (/^Α\/Α$/i.test(c0)) {
      const idx = re => r.findIndex(v => re.test(norm(v)));
      cols = { am: idx(/μητρώου/i), sur: idx(/^Επώνυμο/i), first: idx(/^Όνομα μαθητ/i) };
      continue;
    }
    if (cur && cols && isNum(r[0]) && cols.am >= 0) {
      const am = r[cols.am];
      if (!isNum(am) && !/^\d+$/.test(norm(am))) continue;
      cur.students.push({ am: String(Math.trunc(Number(am))), surname: upper(r[cols.sur]), first: upper(r[cols.first]) });
    }
  }
  const good = out.filter(s => s.name && s.students.length);
  if (!good.length) throw new Error('Δεν βρέθηκαν τμήματα. Είναι το αρχείο «Γενικά στοιχεία μαθητών» του myschool;');
  return good;
}

/**
 * Πρότυπο βαθμολογίας του myschool (187.xls): μία τάξη ανά αρχείο.
 * Γραμμή κεφαλίδων με «Αριθμός μητρώου», στήλες μαθημάτων από τη 5η.
 */
export async function parseGradeTemplate(file) {
  const { rows } = await readRows(file);
  const hr = rows.findIndex(r => r.some(v => /Αριθμός μητρώου/i.test(norm(v))));
  if (hr < 0) throw new Error('Δεν είναι πρότυπο βαθμολογίας του myschool (δεν βρέθηκε η στήλη «Αριθμός μητρώου»).');
  const head = rows[hr];
  const amCol = head.findIndex(v => /Αριθμός μητρώου/i.test(norm(v)));
  const tax = norm((rows.slice(0, hr).find(r => norm(r[0])) || [])[0]);
  const cols = [];
  head.forEach((v, c) => { if (c > amCol + 2 && norm(v)) cols.push({ c, title: norm(v) }); });
  const ams = new Set();
  for (let r = hr + 1; r < rows.length; r++) if (rows[r][amCol] !== '') ams.add(String(Math.trunc(Number(rows[r][amCol]))));
  return { tax, cols, amCol, headerRow: hr, ams };
}

/** Συμπληρώνει μία στήλη του προτύπου με βαθμούς {am: βαθμός} και επιστρέφει νέο .xls (ίδια δομή). */
export async function fillGradeTemplate(file, colIndex, grades) {
  const { wb, ws, rows } = await readRows(file);
  const hr = rows.findIndex(r => r.some(v => /Αριθμός μητρώου/i.test(norm(v))));
  const amCol = rows[hr].findIndex(v => /Αριθμός μητρώου/i.test(norm(v)));
  let filled = 0;
  const missing = new Set(Object.keys(grades));
  for (let r = hr + 1; r < rows.length; r++) {
    const am = String(Math.trunc(Number(rows[r][amCol])));
    if (am in grades) {
      X().utils.sheet_add_aoa(ws, [[grades[am]]], { origin: { r, c: colIndex } });
      filled++; missing.delete(am);
    }
  }
  const out = X().write(wb, { bookType: 'biff8', type: 'array' });
  return { blob: new Blob([out], { type: 'application/vnd.ms-excel' }), filled, missing: [...missing] };
}

/**
 * Απουσίες για τη «Μαζική εισαγωγή απουσιών από Excel» του myschool.
 * Μία γραμμή ανά μαθητή και ημέρα. Στήλες κατά τον οδηγό του myschool: 2 ΑΜ, 6 Σύνολο απουσιών,
 * 7 Αιτία αδικαιολόγητης, 8 Σύνολο δικαιολογημένων, 9 Τύπος δικαιολόγησης, 10 Ημ/νία (ΗΗ/ΜΜ/ΕΕ)· εισαγωγή από τη γραμμή 2.
 * rows: [{ am, surname, first, date, count, cause, just }] — cause 1 = προφορική παρατήρηση με ωριαία απομάκρυνση
 */
export function buildAbsencesXls(rows) {
  const head = ['Α/Α', 'Αριθμός Μητρώου', 'Επώνυμο Μαθητή', 'Όνομα Μαθητή', 'Όνομα Μητέρας', 'Σ',
    'Αιτία αδικαιολόγητης απουσίας', 'Δ', 'Τύπος Δικαιολόγησης', 'Ημ/νία Απουσιών (μορφή ΗΗ/ΜΜ/ΕΕ)'];
  // δικαιολογημένες από την εφαρμογή («Είναι με…» επιβεβαιωμένο, συνάντηση στη Διεύθυνση): τύπος 101, άρθρο 21 – δεν προσμετρώνται
  const data = rows.map((r, i) => [i + 1, Number(r.am), r.surname, r.first, '', r.count, r.cause ? Number(r.cause) : '', r.just ? Number(r.just) : '', r.just ? 101 : '', fmtDateShort(r.date)]);
  const ws = X().utils.aoa_to_sheet([head, ...data]);
  ws['!cols'] = [6, 16, 22, 18, 18, 5, 22, 5, 18, 18].map(w => ({ wch: w }));
  const wb = X().utils.book_new();
  X().utils.book_append_sheet(wb, ws, 'Απουσίες Μαθητών');
  const out = X().write(wb, { bookType: 'biff8', type: 'array' });
  return new Blob([out], { type: 'application/vnd.ms-excel' });
}
