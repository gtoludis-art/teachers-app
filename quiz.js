// Φύλλα απαντήσεων (σαν το ZipGrade): διάταξη, κωδικός φύλλου, βαθμολόγηση, εκτύπωση και ανάγνωση εικόνας.
// Μεταφορά από την Πύλη Εκπαιδευτικών (inc/quiz.php, quiz_print.php, assets/quiz.js) με την ΙΔΙΑ διάταξη χαρτιού.
// Η εικόνα δεν φεύγει ποτέ από τη συσκευή.
import { h } from './util.js';

export const MAXQ = 50;
export const LET = ['A', 'B', 'C', 'D', 'E'];
export const GR = { A: 'Α', B: 'Β', C: 'Γ', D: 'Δ', E: 'Ε' };
export const TYPES = { mc: 'Πολλαπλής επιλογής', tf: 'Σωστό / Λάθος', mt: 'Αντιστοίχιση' };

/* ---------- διάταξη σε mm, μέσα στο πλαίσιο W×H των 4 τετραγώνων ---------- */
const GEO = {   // Α5 οριζόντιο (δύο σε κάθε Α4), έως 20 ερωτήσεις
  v: 2, W: 190, H: 134, mark: 6, code: { x0: 16, pitch: 4.2, size: 3.2, bits: 32 },
  top: 49, rowH: 7.6, rows: 10, cols: [8, 100], numW: 11, pitch: 12, r: 2.7,
};
const GEO_L = { // Α4 όρθιο, 21–50 ερωτήσεις
  v: 3, W: 190, H: 277, mark: 6, code: { x0: 16, pitch: 4.2, size: 3.2, bits: 32 },
  top: 49, rowH: 8.4, rows: 25, cols: [8, 100], numW: 11, pitch: 12, r: 2.7,
};
export const geo = nq => nq > GEO.rows * 2 ? GEO_L : GEO;

/** Αριθμοί όπως τυπώνονται: οι γραμμές μιας αντιστοίχισης (ίδιο g) γίνονται 19α, 19β, … */
const GRS = ['α', 'β', 'γ', 'δ', 'ε', 'στ', 'ζ', 'η', 'θ', 'ι', 'ια', 'ιβ'];
export function labels(items) {
  const out = []; let n = 0, prev = 0, sub = 0;
  for (const it of items) {
    const g = +it.g || 0;
    if (g && g === prev) { sub++; out.push(n + (GRS[sub] || sub + 1)); continue; }
    n++; sub = 0; prev = g; out.push(g ? n + GRS[0] : String(n));
  }
  return out;
}
export const optLabel = (it, L) => L === '-' ? '·' : L === '*' ? '✱' : (it && it.t === 'tf' ? (L === 'A' ? 'Σ' : L === 'B' ? 'Λ' : L) : (GR[L] || L));
export const FROM_GR = { 'Α': 'A', 'Β': 'B', 'Γ': 'C', 'Δ': 'D', 'Ε': 'E', 'Σ': 'A', 'Λ': 'B', 'A': 'A', 'B': 'B', 'C': 'C', 'D': 'D', 'E': 'E', '-': '-', '·': '-', '.': '-', '*': '*', '✱': '*' };

/* ---------- κωδικός φύλλου: 20 bit αριθμός + 12 bit έλεγχος (ίδιο «αλάτι» με την Πύλη) ---------- */
export const check = id => (Math.imul(id ^ 0x5A3C9, 2654435761) >>> 20) & 0xFFF;
export function bits(id) {
  const v = (((id & 0xFFFFF) * 4096) + check(id & 0xFFFFF)) >>> 0;
  const b = [];
  for (let i = 31; i >= 0; i--) b.push(Math.floor(v / 2 ** i) % 2);
  return b;
}

/* ---------- βαθμολόγηση ---------- */
/** σωστή = μονάδες ερώτησης, λάθος ή διπλή = −neg × μονάδες, κενή = 0· επιστρέφει { raw, max, score, per[] } */
export function grade(q, grp, ans) {
  let raw = 0, max = 0; const per = [];
  q.items.forEach((it, i) => {
    const key = grp === 'B' && q.ngroups > 1 ? it.b : it.a;
    const a = ans[i] || '-';
    if (!key) { per.push(null); return; }
    max += it.p;
    if (a === key) { raw += it.p; per.push(1); }
    else if (a === '-') per.push(0);
    else { raw -= (+q.neg || 0) * it.p; per.push(-1); }
  });
  raw = Math.max(0, raw);
  const score = max > 0 ? Math.round(raw / max * q.scale * 100) / 100 : 0;
  return { raw: Math.round(raw * 100) / 100, max: Math.round(max * 100) / 100, score, per };
}
export const cleanAns = (s, nq) => String(s || '').toUpperCase().replace(/[^A-E\-*]/g, '').padEnd(nq, '-').slice(0, nq);

/** Ανάλυση ερωτήσεων: δυσκολία, διακριτικότητα (πάνω 27% − κάτω 27%), κατανομή επιλογών */
export function itemAnalysis(q, sheets) {
  const rows = sheets.filter(s => s.ans != null).map(s => ({ ...grade(q, s.grp, s.ans), grp: s.grp, ans: s.ans }))
    .sort((a, b) => b.score - a.score);
  const N = rows.length, k = Math.max(1, Math.round(N * 0.27));
  return q.items.map((it, i) => {
    let ok = 0, blank = 0; const dist = { A: {}, B: {} };
    for (const r of rows) {
      if (r.per[i] === 1) ok++;
      const a = r.ans[i] || '-'; if (a === '-') blank++;
      const g = r.grp === 'B' && q.ngroups > 1 ? 'B' : 'A';
      dist[g][a] = (dist[g][a] || 0) + 1;
    }
    let hi = 0, lo = 0;
    if (N >= 4) for (let j = 0; j < k; j++) { if (rows[j].per[i] === 1) hi++; if (rows[N - 1 - j].per[i] === 1) lo++; }
    const p = N ? ok / N : null, d = N >= 4 ? (hi - lo) / k : null;
    let flag = '';
    if (p != null && N >= 4) {
      if (p < 0.25) flag = 'Πολύ δύσκολη ή λάθος κλειδί;';
      else if (d != null && d < 0) flag = 'Την απαντούν σωστά περισσότερο οι αδύναμοι: ελέγξτε το κλειδί.';
      else if (d != null && d < 0.15 && p < 0.9) flag = 'Δεν ξεχωρίζει καλούς από αδύναμους.';
    }
    return { i, it, n: N, ok, blank, p, d, dist, flag };
  });
}

/* ---------- εκτύπωση (ίδια διάταξη με την Πύλη) ---------- */
const mm = v => `${+v.toFixed(2)}mm`;
const box = (x, y, w, hh, cls = '', inner = '', style = '') =>
  `<div class="${cls}" style="left:${mm(x)};top:${mm(y)};width:${mm(w)};height:${mm(hh)};${style}">${inner}</div>`;

/**
 * sheets: [{ id, grp, st: {surname, first, am} }]· info: { school, year, title, unit, section, date }
 * Επιστρέφει HTML σελίδων. a5 = ένα φύλλο ανά σελίδα Α5 (μόνο έως 20 ερωτήσεις).
 */
export function sheetsHtml(q, sheets, info, a5) {
  const G = geo(q.items.length), BIG = G.H > 150, A5 = !BIG && a5;
  const PH = A5 ? 148 : 297, LB = labels(q.items), nq = q.items.length;
  const pages = [];
  for (let i = 0; i < sheets.length; i += (A5 || BIG) ? 1 : 2) pages.push(sheets.slice(i, i + ((A5 || BIG) ? 1 : 2)));
  return pages.map(pair => `<div class="qzpage ${A5 ? 'a5' : ''}" style="height:${mm(PH)}">${(A5 || BIG) ? '' : '<div class="cut"><span>✂</span></div>'}
    ${pair.map((sh, half) => {
      const W = G.W, H = G.H, M = G.mark, st = sh.st;
      const grp = q.ngroups > 1 ? sh.grp : '';
      const top = (A5 || BIG) ? (PH - H) / 2 : half * 148.5 + (148.5 - H) / 2;
      let o = `<div class="frame" style="top:${mm(top)};left:${mm((210 - W) / 2)};width:${mm(W)};height:${mm(H)}">`;
      o += box(0, 0, M, M, 'mk') + box(W - M, 0, M, M, 'mk') + box(0, H - M, M, M, 'mk') + box(W - M, H - M, M, M, 'mk');
      bits(sh.id).forEach((b, i) => { if (b) { const cx = G.code.x0 + i * G.code.pitch, s = G.code.size; o += box(cx - s / 2, H - M / 2 - s / 2, s, s, 'bit'); } });
      o += box(152, H - M + 0.6, W - 152 - M - 2, 5, 'id', `Φύλλο <b>${sh.id}</b>`);
      o += box(M + 3, 0.5, 170, 4, 'hd1', h(info.school) + (info.year ? ' · ' + h(info.year) : ''));
      o += box(M + 3, 4.5, W - 2 * M - 6, 6, 'hd2', h(info.title));
      o += box(M + 3, 10.5, W - 2 * M - 6, 5, 'hd3', `${h(info.unit)} · Τμήμα <b>${h(info.section)}</b> · ${h(info.date)}`);
      o += box(M + 3, 16.5, grp ? 136 : W - 2 * M - 6, 12, 'nm', `<small>Ονοματεπώνυμο · Α.Μ. ${h(st.am)}</small><b>${h(st.surname)} ${h(st.first)}</b>`);
      if (grp) o += box(W - M - 3 - 32, 16.5, 32, 12, 'grp', `<small>ΟΜΑΔΑ</small><b>${GR[grp]}</b>`);
      o += box(M + 3, 30.5, 136, 11, 'ins',
        'Γεμίστε <b>ολόκληρο</b> τον κύκλο <i></i> με <b>μαύρο ή μπλε στυλό</b>, <b>μία</b> απάντηση ανά ερώτηση (όχι ✕ ή ✓).<br>' +
        'Για αλλαγή ζητήστε νέο φύλλο. Σωστό/Λάθος: <b>Σ</b> ή <b>Λ</b>. Μη γράφετε στα μαύρα τετράγωνα και στο κάτω μέρος.' +
        ((+q.neg || 0) > 0 ? '<br><b>Η λάθος απάντηση αφαιρεί μονάδες· η κενή όχι.</b>' : ''));
      o += box(W - M - 3 - 32, 30.5, 32, 11, 'gr', `Βαθμός<br>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;/ ${q.scale}`);
      const cols = Math.ceil(nq / G.rows) || 1;
      for (let c = 0; c < Math.min(2, cols); c++) {
        const x0 = G.cols[c], nIn = Math.min(G.rows, nq - c * G.rows);
        let maxN = 0;
        for (let r = 0; r < nIn; r++) maxN = Math.max(maxN, q.items[c * G.rows + r].n);
        for (let k = 0; k < maxN; k++) { const cx = x0 + G.numW + G.r + k * G.pitch; o += box(cx - 4, G.top - 4.5, 8, 4, 'ch', GR[LET[k]]); }
        for (let r = 0; r < nIn; r++) {
          const qi = c * G.rows + r, it = q.items[qi], y = G.top + r * G.rowH, cy = y + G.rowH / 2;
          o += box(x0, y, G.numW + G.r * 2 + 4 * G.pitch + 2, G.rowH, 'row');
          o += box(x0, y, G.numW, G.rowH, 'qn', h(LB[qi]) + (it.t === 'tf' ? '<small>Σ/Λ</small>' : ''));
          for (let k = 0; k < it.n; k++) {
            const cx = x0 + G.numW + G.r + k * G.pitch;
            o += box(cx - G.r, cy - G.r, 2 * G.r, 2 * G.r, 'c', h(optLabel(it, LET[k])));
          }
        }
      }
      if (cols > 1) o += box((G.cols[0] + G.numW + 2 * G.r + 4 * G.pitch + 2 + G.cols[1]) / 2, G.top - 5, 0.3, G.rows * G.rowH + 5, 'sep');
      return o + '</div>';
    }).join('')}</div>`).join('');
}

/* ===================== ανάγνωση εικόνας (ίδιος αλγόριθμος με την Πύλη) ===================== */
export function grayOf(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width: w, height: hh } = canvas;
  const d = ctx.getImageData(0, 0, w, hh).data;
  const g = new Uint8Array(w * hh);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
  return { g, w, h: hh };
}
function otsu(g) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < g.length; i += 3) hist[g[i]]++;
  let total = 0, sum = 0;
  for (let t = 0; t < 256; t++) { total += hist[t]; sum += t * hist[t]; }
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; thr = t; }
  }
  return thr;
}
function findMarkers(img) {
  const sc = Math.min(1, 900 / Math.max(img.w, img.h));
  const w = Math.max(1, Math.round(img.w * sc)), hh = Math.max(1, Math.round(img.h * sc));
  const thr = Math.min(otsu(img.g), 150);
  const bin = new Uint8Array(w * hh);
  for (let y = 0; y < hh; y++) {
    const sy = Math.min(img.h - 1, Math.floor(y / sc)) * img.w;
    for (let x = 0; x < w; x++) bin[y * w + x] = img.g[sy + Math.min(img.w - 1, Math.floor(x / sc))] < thr ? 1 : 0;
  }
  const lab = new Int32Array(w * hh), stack = new Int32Array(w * hh);
  const cands = [];
  const big = Math.max(w, hh), minS = big * 0.012, maxS = big * 0.07;
  let n = 0;
  for (let p = 0; p < w * hh; p++) {
    if (!bin[p] || lab[p]) continue;
    n++; let sp = 0; stack[sp++] = p; lab[p] = n;
    let area = 0, sx = 0, sy = 0, x0 = w, y0 = hh, x1 = 0, y1 = 0;
    while (sp) {
      const q = stack[--sp], x = q % w, y = (q - x) / w;
      area++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && bin[q - 1] && !lab[q - 1]) { lab[q - 1] = n; stack[sp++] = q - 1; }
      if (x < w - 1 && bin[q + 1] && !lab[q + 1]) { lab[q + 1] = n; stack[sp++] = q + 1; }
      if (y > 0 && bin[q - w] && !lab[q - w]) { lab[q - w] = n; stack[sp++] = q - w; }
      if (y < hh - 1 && bin[q + w] && !lab[q + w]) { lab[q + w] = n; stack[sp++] = q + w; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw < minS || bh < minS || bw > maxS || bh > maxS) continue;
    const asp = bw / bh;
    if (asp < 0.6 || asp > 1.65) continue;
    if (area / (bw * bh) < 0.72) continue;
    cands.push({ x: (sx / area + 0.5) / sc, y: (sy / area + 0.5) / sc, s: Math.sqrt(area) / sc });
  }
  if (cands.length < 4) return null;
  const pick = f => cands.reduce((a, c) => (f(c) > f(a) ? c : a));
  const tl = pick(c => -(c.x + c.y)), br = pick(c => c.x + c.y), tr = pick(c => c.x - c.y), bl = pick(c => c.y - c.x);
  const pts = [tl, tr, br, bl];
  if (new Set(pts).size < 4) return null;
  const ss = pts.map(p => p.s), mx = Math.max(...ss), mn = Math.min(...ss);
  if (mn < mx * 0.45) return null;
  const area = Math.abs((tr.x - bl.x) * (br.y - tl.y) - (br.x - tl.x) * (tr.y - bl.y)) / 2;
  if (area < img.w * img.h * 0.12) return null;
  return pts;
}
function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    if (Math.abs(A[c][c]) < 1e-12) return null;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const hh = b.map((v, i) => v / A[i][i]);
  return [hh[0], hh[1], hh[2], hh[3], hh[4], hh[5], hh[6], hh[7], 1];
}
const proj = (H, x, y) => { const z = H[6] * x + H[7] * y + 1; return [(H[0] * x + H[1] * y + H[2]) / z, (H[3] * x + H[4] * y + H[5]) / z]; };
function px(img, H, x, y) {
  const [u, v] = proj(H, x, y);
  const xi = Math.round(u), yi = Math.round(v);
  if (xi < 0 || yi < 0 || xi >= img.w || yi >= img.h) return 255;
  return img.g[yi * img.w + xi];
}
function paperWhite(img, H, cx, cy, r) {
  const v = [];
  for (let k = 0; k < 20; k++) { const a = (k / 20) * Math.PI * 2; v.push(px(img, H, cx + r * Math.cos(a), cy + r * 0.92 * Math.sin(a))); }
  v.sort((a, b) => a - b);
  return Math.max(v[Math.floor(v.length * 0.8)], 90);
}
function fillRatio(img, H, cx, cy, rad, square, white) {
  const thr = white * 0.62;
  let n = 0, dark = 0;
  const st = rad / 5;
  for (let dy = -rad; dy <= rad + 1e-9; dy += st) {
    for (let dx = -rad; dx <= rad + 1e-9; dx += st) {
      if (!square && dx * dx + dy * dy > rad * rad) continue;
      n++; if (px(img, H, cx + dx, cy + dy) < thr) dark++;
    }
  }
  return n ? dark / n : 0;
}
function readCode(img, H, G) {
  const c = G.code, y = G.H - G.mark / 2;
  const white = paperWhite(img, H, G.W / 2, y - 5, 3);
  let v = 0;
  for (let i = 0; i < c.bits; i++) {
    const f = fillRatio(img, H, c.x0 + i * c.pitch, y, c.size * 0.28, true, white);
    v = (v * 2) + (f > 0.5 ? 1 : 0);
  }
  const id = Math.floor(v / 4096), chk = v % 4096;
  return id > 0 && check(id) === chk ? id : 0;
}
// δοκιμάζουμε και τις δύο διατάξεις (Α5 οριζόντιο, Α4 όρθιο): οι αναλογίες τις ξεχωρίζουν
function locate(img) {
  const pts = findMarkers(img);
  if (!pts) return { error: 'Δεν φαίνονται τα 4 μαύρα τετράγωνα των γωνιών.' };
  for (const G of [GEO, GEO_L]) {
    const m = G.mark / 2;
    const L = [[m, m], [G.W - m, m], [G.W - m, G.H - m], [m, G.H - m]];
    for (let k = 0; k < 4; k++) {
      const dst = [0, 1, 2, 3].map(i => { const p = pts[(i + k) % 4]; return [p.x, p.y]; });
      const sw = (Math.hypot(dst[1][0] - dst[0][0], dst[1][1] - dst[0][1]) + Math.hypot(dst[2][0] - dst[3][0], dst[2][1] - dst[3][1])) / 2;
      const sh = (Math.hypot(dst[3][0] - dst[0][0], dst[3][1] - dst[0][1]) + Math.hypot(dst[2][0] - dst[1][0], dst[2][1] - dst[1][1])) / 2;
      const ar = sw / Math.max(1, sh), want = (G.W - G.mark) / (G.H - G.mark);
      if (ar < want * 0.78 || ar > want * 1.28) continue;
      const H = homography(L, dst);
      if (!H) continue;
      const id = readCode(img, H, G);
      if (id) return { id, H, G };
    }
  }
  return { error: 'Δεν διαβάστηκε ο κωδικός του φύλλου (κάτω μέρος) ή δεν φαίνεται ολόκληρο το φύλλο.' };
}
function crop(img, x0, y0, w, hh) {
  const g = new Uint8Array(w * hh);
  for (let y = 0; y < hh; y++) g.set(img.g.subarray((y0 + y) * img.w + x0, (y0 + y) * img.w + x0 + w), y * w);
  return { g, w, h: hh };
}
/** Όλα τα φύλλα μιας εικόνας: ολόκληρη ή μισά (σαρωμένο Α4 με δύο φύλλα) */
export function locateAll(img) {
  const whole = locate(img);
  if (whole.id) return [{ ...whole, img }];
  const out = [], seen = new Set();
  const hw = Math.floor(img.w / 2), hh = Math.floor(img.h / 2);
  const parts = img.h >= img.w ? [[0, 0, img.w, hh], [0, hh, img.w, img.h - hh], [0, 0, hw, img.h], [hw, 0, img.w - hw, img.h]]
    : [[0, 0, hw, img.h], [hw, 0, img.w - hw, img.h], [0, 0, img.w, hh], [0, hh, img.w, img.h - hh]];
  for (const [x, y, w, hh2] of parts) {
    if (out.length >= 2) break;
    const sub = crop(img, x, y, w, hh2);
    const r = locate(sub);
    if (r.id && !seen.has(r.id)) { seen.add(r.id); out.push({ ...r, img: sub }); }
  }
  if (!out.length) out.error = whole.error;
  return out;
}
const ON = 0.45, MAYBE = 0.22;
/** Απαντήσεις: γράμμα, '-' κενή, '*' δύο κύκλοι· και ποιες είναι αβέβαιες */
export function readAnswers(img, H, G, items) {
  let ans = '', uns = '';
  items.forEach((it, i) => {
    const col = Math.floor(i / G.rows), row = i % G.rows;
    const cy = G.top + row * G.rowH + G.rowH / 2;
    const f = [];
    for (let k = 0; k < it.n; k++) {
      const cx = G.cols[col] + G.numW + G.r + k * G.pitch;
      const white = paperWhite(img, H, cx, cy, G.r + 0.9);
      f.push(fillRatio(img, H, cx, cy, G.r - 1.0, false, white));
    }
    const ord = f.map((v, k) => [v, k]).sort((a, b) => b[0] - a[0]);
    const [b1, k1] = ord[0], b2 = ord[1] ? ord[1][0] : 0;
    let a = '-', u = false;
    if (b1 >= ON) {
      if (b2 >= ON) { a = '*'; u = b2 < ON + 0.1; }
      else { a = LET[k1]; u = b2 >= MAYBE || b1 < ON + 0.08; }
    } else if (b1 >= MAYBE) {
      if (b1 > 2 * b2) a = LET[k1];
      u = true;
    }
    ans += a; uns += u ? '1' : '0';
  });
  return { ans, uns };
}
