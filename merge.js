// Συγχώνευση αρχείων βαθμολογίας (πρότυπο 187.xls του myschool) από πολλούς καθηγητές της ίδιας τάξης.
// Βάση = το πρώτο αρχείο· από τα υπόλοιπα παίρνουμε κάθε μη κενό κελί βαθμού. Διαφορές στο ίδιο κελί αναφέρονται.
import { $, h, toast, download } from './util.js';

const X = window.XLSX;
const norm = v => String(v ?? '').replace(/\s+/g, ' ').trim();

async function load(file) {
  const wb = X.read(await file.arrayBuffer(), { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = X.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
  const hr = rows.findIndex(r => r.some(v => /Αριθμός μητρώου/i.test(norm(v))));
  if (hr < 0) throw new Error(`«${file.name}»: δεν είναι αρχείο βαθμολογίας του myschool.`);
  const amCol = rows[hr].findIndex(v => /Αριθμός μητρώου/i.test(norm(v)));
  const tax = norm((rows.slice(0, hr).find(r => norm(r[0])) || [])[0]);
  const head = rows[hr].map(norm);
  const rowOf = new Map();
  for (let r = hr + 1; r < rows.length; r++) if (rows[r][amCol] !== '') rowOf.set(String(Math.trunc(Number(rows[r][amCol]))), r);
  return { file, wb, ws, rows, hr, amCol, tax, head, rowOf };
}

$('#pick').onclick = () => {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.xls,.xlsx'; inp.multiple = true;
  inp.onchange = () => run([...inp.files]).catch(e => toast(e.message, 'err'));
  inp.click();
};

async function run(files) {
  if (!files.length) return;
  const docs = [];
  for (const f of files) docs.push(await load(f));
  const base = docs[0];
  const taxes = new Set(docs.map(d => d.tax));
  if (taxes.size > 1) throw new Error(`Τα αρχεία είναι από διαφορετικές τάξεις (${[...taxes].join(', ')}). Συγχωνεύστε κάθε τάξη χωριστά.`);
  for (const d of docs) if (d.head.join('|') !== base.head.join('|')) throw new Error(`«${d.file.name}»: οι στήλες μαθημάτων διαφέρουν από το «${base.file.name}». Είναι από το ίδιο πρότυπο της τάξης;`);

  const firstCol = base.amCol + 3;
  const merged = new Map();          // "r,c" -> { v, from }
  const conflicts = [];
  const perFile = [];
  const unknown = [];
  for (const d of docs) {
    const cols = new Map();
    for (const [am, r] of d.rowOf) {
      const br = base.rowOf.get(am);
      for (let c = firstCol; c < d.head.length; c++) {
        const v = d.rows[r][c];
        if (v === '' || v == null) continue;
        if (br == null) { unknown.push(`${d.file.name}: ΑΜ ${am}`); continue; }
        const k = `${br},${c}`;
        const prev = merged.get(k);
        if (prev && String(prev.v) !== String(v)) conflicts.push({ am, col: d.head[c], a: prev, b: { v, from: d.file.name } });
        if (!prev) merged.set(k, { v, from: d.file.name });
        cols.set(d.head[c], (cols.get(d.head[c]) || 0) + 1);
      }
    }
    perFile.push({ name: d.file.name, cols });
  }

  // γράφουμε όλα τα κελιά στη βάση
  for (const [k, { v }] of merged) {
    const [r, c] = k.split(',').map(Number);
    X.utils.sheet_add_aoa(base.ws, [[v]], { origin: { r, c } });
  }
  const byCol = new Map();
  for (const k of merged.keys()) { const c = Number(k.split(',')[1]); byCol.set(c, (byCol.get(c) || 0) + 1); }

  $('#out').innerHTML = `
    <div class="card">
      <h2>Τάξη ${h(base.tax || '?')} · ${docs.length} αρχεία</h2>
      <table class="grid"><thead><tr><th>Αρχείο</th><th>Στήλες με βαθμούς</th></tr></thead><tbody>
        ${perFile.map(p => `<tr><td class="small">${h(p.name)}</td><td class="small">${[...p.cols].map(([t, n]) => `${h(t)} <span class="muted">(${n})</span>`).join('<br>') || '<span class="warnc">κανένας βαθμός</span>'}</td></tr>`).join('')}
      </tbody></table>
      <h2>Ενιαίο αρχείο</h2>
      <table class="grid"><thead><tr><th>Μάθημα</th><th class="num">Βαθμοί</th><th class="num">Μαθητές τάξης</th></tr></thead><tbody>
        ${[...byCol].sort((a, b) => a[0] - b[0]).map(([c, n]) => `<tr><td class="small">${h(base.head[c])}</td><td class="num">${n}</td><td class="num muted">${base.rowOf.size}</td></tr>`).join('')}
      </tbody></table>
      ${conflicts.length ? `<div class="card warnbox"><b class="warnc">Διαφορές (${conflicts.length})</b> — κρατήθηκε ο βαθμός του πρώτου αρχείου. Ελέγξτε με τους καθηγητές:
        <ul class="small">${conflicts.slice(0, 50).map(x => `<li>ΑΜ ${h(x.am)} · ${h(x.col)}: ${h(x.a.v)} (${h(x.a.from)}) ≠ ${h(x.b.v)} (${h(x.b.from)})</li>`).join('')}</ul></div>` : '<p class="okc small">Δεν υπάρχουν διαφορές μεταξύ των αρχείων.</p>'}
      ${unknown.length ? `<p class="warnc small">${unknown.length} βαθμοί αφορούν μαθητές που δεν υπάρχουν στο πρώτο αρχείο και αγνοήθηκαν.</p>` : ''}
      <p><button class="primary" id="dl">⬇ Λήψη ενιαίου αρχείου (.xls)</button></p>
    </div>`;
  $('#dl').onclick = () => {
    const out = X.write(base.wb, { bookType: 'biff8', type: 'array' });
    download(`vathmologia_taxi_${base.tax || 'X'}_enaio.xls`, new Blob([out], { type: 'application/vnd.ms-excel' }));
  };
}
