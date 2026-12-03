// Συγχρονισμός κινητού ↔ υπολογιστή μέσω της Πύλης, με κρυπτογράφηση από άκρη σε άκρη.
//
// Στην Πύλη ανεβαίνει ΜΟΝΟ ένα κρυπτογραφημένο πακέτο (ίδιο με το αντίγραφο ασφαλείας .tapp).
// Το κλειδί υπάρχει μόνο στις συσκευές του εκπαιδευτικού· η Πύλη και ο διαχειριστής δεν μπορούν να το ανοίξουν.
//
// Κάθε συσκευή κρατά την «τελευταία κοινή εκδοχή» (βάση). Όταν και οι δύο πλευρές άλλαξαν,
// οι αλλαγές συνδυάζονται τριμερώς (βάση / δικές μας / της Πύλης), εγγραφή προς εγγραφή:
// ώρες, διαγωνίσματα, βαθμοί, μαθητές κ.λπ. Μόνο όταν το ΙΔΙΟ πεδίο άλλαξε και στις δύο, κρατιέται της συσκευής.
import { store } from './store.js';
import { portalOf, vaultGet, vaultPut, vaultDelete } from './portal.js';

/* ================= τριμερής συνδυασμός ================= */
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x) && !(x instanceof Uint8Array);
const prim = x => x === null || typeof x !== 'object';

export function same(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a).filter(k => a[k] !== undefined), kb = Object.keys(b).filter(k => b[k] !== undefined);
    return ka.length === kb.length && ka.every(k => same(a[k], b[k]));
  }
  return false;
}

// κλειδί ταυτότητας για πίνακες εγγραφών (id ή ΑΜ μαθητή)
function idKey(...arrs) {
  const all = arrs.flatMap(a => Array.isArray(a) ? a : []);
  if (!all.length || !all.every(isObj)) return null;
  for (const k of ['id', 'am']) if (all.every(x => x[k] != null)) return k;
  return null;
}

export function merge3(base, mine, theirs) {
  if (same(mine, theirs)) return mine;
  if (same(base, mine)) return theirs;
  if (same(base, theirs)) return mine;
  // άλλαξαν και οι δύο
  if (isObj(mine) && isObj(theirs)) {
    const b = isObj(base) ? base : {};
    const out = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const v = merge3(b[k], mine[k], theirs[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const b = Array.isArray(base) ? base : [];
    // σύνολα απλών τιμών (π.χ. ΑΜ απόντων, τμήματα μαθητή)
    if ([...mine, ...theirs, ...b].every(prim)) {
      const inB = new Set(b), inM = new Set(mine), inT = new Set(theirs);
      const keep = x => (inM.has(x) && inT.has(x)) || (inM.has(x) && !inB.has(x)) || (inT.has(x) && !inB.has(x));
      return [...new Set([...theirs, ...mine])].filter(keep);
    }
    const key = idKey(b, mine, theirs);
    if (key) {
      const mapOf = a => new Map(a.map(x => [String(x[key]), x]));
      const B = mapOf(b), M = mapOf(mine), T = mapOf(theirs);
      const order = [...new Set([...theirs.map(x => String(x[key])), ...mine.map(x => String(x[key]))])];
      const out = [];
      for (const id of order) {
        const v = merge3(B.get(id), M.get(id), T.get(id));   // διαγραφή στη μία πλευρά + αλλαγή στην άλλη → μένει η αλλαγή
        if (v !== undefined) out.push(v);
      }
      return out;
    }
  }
  if (mine === undefined) return theirs;         // σβήστηκε εδώ, άλλαξε εκεί: μένει η αλλαγή
  if (theirs === undefined) return mine;
  return mine;   // σύγκρουση στην ίδια τιμή: κρατάμε της συσκευής
}

/* ================= μηχανή συγχρονισμού ================= */
// τα στοιχεία σύνδεσης με την Πύλη είναι της συσκευής και δεν συγχρονίζονται
export const strip = S => { const { portal, ...rest } = S; return JSON.parse(JSON.stringify(rest)); };

let ctx = null;            // { getS, setS, save, migrate, onChange }
let timer = null, running = null, again = false, forcePush = false;
// αλλαγή κωδικού / νέος κωδικός ανάκτησης: να ανέβουν τα νέα τυλίγματα ακόμη κι αν τα δεδομένα δεν άλλαξαν
export function wrapsChanged() { forcePush = true; schedule(500); }
export const status = { state: 'idle', at: null, error: '', mismatch: false };

export const cloudOn = S => !!(S && portalOf(S).token && portalOf(S).cloud);

export function initCloud(c) {
  ctx = c;
  addEventListener('online', () => schedule(500));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { if (timer) { clearTimeout(timer); timer = null; syncNow(); } }
    else schedule(800);                                     // επιστροφή στην εφαρμογή: πάρε τις αλλαγές της άλλης συσκευής
  });
  setInterval(() => { if (document.visibilityState === 'visible') schedule(0); }, 2 * 60 * 1000);
}

export function schedule(ms = 4000) {
  const S = ctx?.getS();
  if (!cloudOn(S) || !store.isOpen()) return;
  clearTimeout(timer);
  timer = setTimeout(() => { timer = null; syncNow(); }, ms);
}

class Conflict extends Error {}

export const pending = () => !!timer || !!running;

export async function syncNow() {
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do { again = false; await once(); } while (again);
      status.state = 'ok'; status.at = new Date().toISOString(); status.error = ''; status.mismatch = false;
    } catch (e) {
      status.state = 'error';
      status.error = e.offline ? 'Χωρίς σύνδεση — θα συγχρονιστεί μόλις υπάρξει internet.' : e.message;
      if (e.status === 401) { portalOf(ctx.getS()).token = ''; await ctx.save(); }
    } finally { running = null; ctx?.onChange?.(); }
  })();
  return running;
}

async function push(token, baseRev, data) {
  try { const rev = (await vaultPut(token, baseRev, await store.exportBackup(data))).rev; forcePush = false; return rev; }
  catch (e) { if (e.status === 409) throw new Conflict(); throw e; }
}

async function once() {
  const S0 = ctx.getS();
  if (!cloudOn(S0) || !store.isOpen()) return;
  const token = portalOf(S0).token;
  status.state = 'busy'; ctx.onChange?.();
  for (let attempt = 0; attempt < 4; attempt++) {
    const local = strip(ctx.getS());
    const base = await store.getSyncBase();
    const remote = await vaultGet(token);
    try {
      if (!remote.data) {                                               // πρώτη συσκευή: ανεβάζουμε
        await store.setSyncBase(await push(token, remote.rev || 0, local), local);
        return;
      }
      if (base && remote.rev === base.rev) {                            // η Πύλη δεν άλλαξε από τον τελευταίο συγχρονισμό
        if (!same(local, base.data) || forcePush) await store.setSyncBase(await push(token, remote.rev, local), local);
        return;
      }
      let theirs = await store.openWithKey(remote.data);
      if (theirs === null) {                                            // άλλο κλειδί: η άλλη συσκευή στήθηκε χωριστά
        status.mismatch = true;
        throw new Error('Στην Πύλη υπάρχουν δεδομένα από άλλη συσκευή που στήθηκε χωριστά. Ενώστε τις συσκευές από τις Ρυθμίσεις.');
      }
      await store.adoptWraps(remote.data);                              // αλλαγή κωδικού / νέος κωδικός ανάκτησης στην άλλη συσκευή
      theirs = strip(ctx.migrate(theirs));
      const merged = merge3(base ? base.data : {}, local, theirs);
      await apply(local, merged);
      if (same(merged, theirs) && !forcePush) { await store.setSyncBase(remote.rev, merged); return; }
      await store.setSyncBase(await push(token, remote.rev, merged), merged);
      return;
    } catch (e) { if (!(e instanceof Conflict)) throw e; }               // κάποιος άλλος ανέβασε στο μεταξύ: ξανά
  }
  throw new Error('Ο συγχρονισμός δεν ολοκληρώθηκε (πολλές ταυτόχρονες αλλαγές). Θα ξαναδοκιμάσει.');
}

// εφαρμογή του αποτελέσματος, κρατώντας ό,τι άλλαξε ο χρήστης όσο περιμέναμε το δίκτυο
async function apply(snapshot, merged) {
  const cur = ctx.getS();
  const now = strip(cur);
  const final = same(now, snapshot) ? merged : merge3(snapshot, now, merged);
  if (same(final, now)) return;
  ctx.setS({ ...ctx.migrate(JSON.parse(JSON.stringify(final))), portal: cur.portal });
  await ctx.save();
  ctx.onChange?.(true);
}

/* ---------- ενέργειες από τις Ρυθμίσεις ---------- */
export async function enable(S) {
  portalOf(S).cloud = true;
  await ctx.save();
  await syncNow();
}

export async function disable(S, alsoServer) {
  const P = portalOf(S);
  if (alsoServer && P.token) await vaultDelete(P.token);
  P.cloud = false;
  await store.clearSyncBase();
  await ctx.save();
  status.state = 'idle'; status.error = ''; status.mismatch = false;
}

// ένωση με τα δεδομένα άλλης συσκευής που είχε άλλο κλειδί: η συσκευή παίρνει το κλειδί (και τον κωδικό) της άλλης
export async function joinOther(secret) {
  const S = ctx.getS(), P = portalOf(S);
  const remote = await vaultGet(P.token);
  if (!remote.data) throw new Error('Δεν βρέθηκαν δεδομένα στην Πύλη.');
  const local = strip(S);
  const r = await store.adoptKeyOf(remote.data, secret);
  const theirs = strip(ctx.migrate(r.data));
  const merged = merge3({}, local, theirs);
  ctx.setS({ ...ctx.migrate(merged), portal: P });
  await ctx.save();
  await store.setSyncBase(same(merged, theirs) ? remote.rev : await push(P.token, remote.rev, merged), merged);
  status.mismatch = false;
  return r.via;
}

// νέα συσκευή: φέρνει τα δεδομένα από την Πύλη (μετά τη σύνδεση στην Πύλη)
export async function fetchRemote(token) { return vaultGet(token); }
export async function adoptRemote(remote, secret, portal) {
  const r = await store.restoreBackup(remote.data, secret);
  const S = { ...ctx.migrate(r.data), portal: { ...portal, cloud: true } };
  ctx.setS(S);
  await ctx.save();
  await store.setSyncBase(remote.rev, strip(S));
  return r.via;
}
