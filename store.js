// Κρυπτογραφημένη αποθήκευση στη συσκευή (IndexedDB + AES-GCM, κλειδί από τον κωδικό με PBKDF2).
// Τίποτα δεν φεύγει από τη συσκευή· χωρίς τον κωδικό τα δεδομένα δεν διαβάζονται.

const DB_NAME = 'teachers-app';
const STORE = 'kv';
const ITER = 310000;
const enc = new TextEncoder();
const dec = new TextDecoder();

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kvGet(k) {
  const db = await idb();
  return new Promise((res, rej) => {
    const r = db.transaction(STORE).objectStore(STORE).get(k);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kvSet(k, v) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).put(v, k);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}
async function kvDel(k) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).delete(k);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}

// το κλειδί ως 32 bytes (ίδια με το παλιό deriveKey AES-256), ώστε να μπορεί να «τυλιχτεί» και για Face ID/δακτυλικό
async function deriveRaw(password, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, 256));
}
const keyOf = raw => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
async function deriveKey(password, salt) { return keyOf(await deriveRaw(password, salt)); }

async function seal(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return { iv, ct: new Uint8Array(ct) };
}
async function open(key, box) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.ct);
  return JSON.parse(dec.decode(pt));
}

const b64 = u8 => btoa(String.fromCharCode(...u8));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

let KEY = null;
let RAW = null;    // τα bytes του κλειδιού δεδομένων, μόνο όσο η εφαρμογή είναι ανοιχτή
async function setRaw(raw) { RAW = raw; KEY = await keyOf(raw); }

/* Το κλειδί των δεδομένων (RAW) είναι σταθερό και φυλάγεται «τυλιγμένο»:
 *  - 'pw'  : με τον κωδικό του εκπαιδευτικού
 *  - 'rec' : με τον κωδικό ανάκτησης
 *  - 'bio' : με Face ID/δακτυλικό (μόνο σε αυτή τη συσκευή)
 * Έτσι η αλλαγή κωδικού δεν ακυρώνει τον κωδικό ανάκτησης ούτε το βιομετρικό.
 * Παλιές αποθήκες (πριν το 'pw'): RAW = PBKDF2(κωδικός, vault.salt) — μετατρέπονται στο πρώτο άνοιγμα. */
async function wrapWith(secret, raw, iter = ITER) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await keyOf(await deriveRawIter(secret, salt, iter));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { salt, iv, ct: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, raw)), iter, at: Date.now() };
}
async function unwrapWith(secret, w) {
  const k = await keyOf(await deriveRawIter(secret, w.salt, w.iter || ITER));
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: w.iv }, k, w.ct));
}
async function deriveRawIter(secret, salt, iter) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, 256));
}

// Κωδικός ανάκτησης: 24 χαρακτήρες (120 bit), χωρίς I, L, O, U για να μη μπερδεύονται
const REC_ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const REC_ITER = 100000;
export function normRecovery(code) {
  return String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
}
function newRecoveryCode() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  const s = [...b].map(x => REC_ABC[x & 31]).join('');
  return s.match(/.{4}/g).join('-');
}

// κωδικός (ή κωδικός ανάκτησης) → κλειδί δεδομένων, από τα «τυλίγματα» που δίνονται
async function rawFrom(secret, { pw, rec, legacySalt, ct, iv }) {
  if (pw) { try { return { raw: await unwrapWith(secret, pw), via: 'pw' }; } catch {} }
  else if (legacySalt) {
    const raw = await deriveRaw(secret, legacySalt);
    try { await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await keyOf(raw), ct); return { raw, via: 'pw' }; } catch {}
  }
  const n = normRecovery(secret);
  if (rec && n.length === 24) { try { return { raw: await unwrapWith(n, rec, rec.iter), via: 'rec' }; } catch {} }
  return null;
}

export const store = {
  async exists() { return !!(await kvGet('vault')); },

  // νέα αποθήκη: τυχαίο κλειδί δεδομένων, τυλιγμένο με τον κωδικό
  async create(password, data) {
    await setRaw(crypto.getRandomValues(new Uint8Array(32)));
    await kvSet('pw', await wrapWith(password, RAW));
    await kvDel('bio'); await kvDel('rec'); await kvDel('syncbase');      // ανήκαν στο παλιό κλειδί
    await this.save(data);
  },

  async unlock(password) {
    const v = await kvGet('vault');
    if (!v) throw new Error('Δεν υπάρχουν δεδομένα.');
    const pw = await kvGet('pw');
    const r = await rawFrom(password, { pw, legacySalt: v.salt, iv: v.iv, ct: v.ct });
    if (!r || r.via !== 'pw') throw new Error('Λάθος κωδικός.');
    const data = await open(await keyOf(r.raw), v);
    await setRaw(r.raw);
    if (!pw) await kvSet('pw', await wrapWith(password, RAW));   // μετατροπή παλιάς αποθήκης
    return data;
  },

  // ο κωδικός άλλαξε σε άλλη συσκευή: το νέο «τύλιγμα» από την Πύλη ανοίγει το ίδιο κλειδί και τα δεδομένα εδώ (null αν όχι)
  async unlockViaRemote(text, secret) {
    let f; try { f = JSON.parse(text); } catch { return null; }
    if (!f.pw) return null;
    const w = { salt: unb64(f.pw.salt), iv: unb64(f.pw.iv), ct: unb64(f.pw.ct), iter: f.pw.iter, at: f.pw.at };
    let raw; try { raw = await unwrapWith(secret, w); } catch { return null; }
    const v = await kvGet('vault'); if (!v) return null;
    let data; try { data = await open(await keyOf(raw), v); } catch { return null; }
    await setRaw(raw);
    await kvSet('pw', w);
    return data;
  },

  async save(data) {
    if (!KEY) throw new Error('Η εφαρμογή είναι κλειδωμένη.');
    const box = await seal(KEY, data);
    await kvSet('vault', { ...box, at: Date.now() });
  },

  // αλλαγή κωδικού: ίδιο κλειδί δεδομένων, νέο «τύλιγμα»· κωδικός ανάκτησης και βιομετρικό μένουν
  async changePassword(oldPw, newPw) {
    const v = await kvGet('vault');
    const r = await rawFrom(oldPw, { pw: await kvGet('pw'), legacySalt: v.salt, iv: v.iv, ct: v.ct });
    if (!r || r.via !== 'pw') throw new Error('Λάθος τρέχων κωδικός.');
    await kvSet('pw', await wrapWith(newPw, r.raw));
  },

  // ορισμός νέου κωδικού χωρίς τον παλιό (μετά από ξεκλείδωμα με κωδικό ανάκτησης)
  async setPassword(newPw) {
    if (!RAW) throw new Error('Η εφαρμογή είναι κλειδωμένη.');
    await kvSet('pw', await wrapWith(newPw, RAW));
  },

  /* ---------- κωδικός ανάκτησης ---------- */
  async recInfo() { const r = await kvGet('rec'); return r ? { at: r.at } : null; },
  // νέος κωδικός ανάκτησης (ο προηγούμενος παύει να ισχύει)· επιστρέφεται μία φορά, δεν αποθηκεύεται
  async recCreate() {
    if (!RAW) throw new Error('Ανοίξτε πρώτα την εφαρμογή.');
    const code = newRecoveryCode();
    await kvSet('rec', await wrapWith(normRecovery(code), RAW, REC_ITER));
    return code;
  },
  async recUnlock(code) {
    const v = await kvGet('vault'), rec = await kvGet('rec');
    if (!v) throw new Error('Δεν υπάρχουν δεδομένα.');
    if (!rec) throw new Error('Σε αυτή τη συσκευή δεν έχει δημιουργηθεί κωδικός ανάκτησης.');
    if (normRecovery(code).length !== 24) throw new Error('Ο κωδικός ανάκτησης έχει 24 χαρακτήρες (6 ομάδες των 4).');
    let raw;
    try { raw = await unwrapWith(normRecovery(code), rec); } catch { throw new Error('Λάθος κωδικός ανάκτησης.'); }
    const data = await open(await keyOf(raw), v);
    await setRaw(raw);
    return data;
  },

  lock() { KEY = null; RAW = null; },
  isOpen() { return !!KEY; },

  async wipe() { KEY = null; RAW = null; for (const k of ['vault', 'pw', 'rec', 'bio', 'syncbase']) await kvDel(k); },

  /* ---------- Face ID / δακτυλικό (WebAuthn με επέκταση PRF) ----------
   * Το passkey της συσκευής δίνει, μόνο μετά από Face ID/δακτυλικό, 32 «μυστικά» bytes (PRF).
   * Με αυτά κρυπτογραφείται ένα αντίγραφο του κλειδιού των δεδομένων. Χωρίς βιομετρικό δεν ανοίγει. */
  bioSupported() { return !!(window.PublicKeyCredential && navigator.credentials?.create); },
  async bioEnrolled() { return !!(await kvGet('bio')); },
  async bioDisable() { await kvDel('bio'); },

  async bioEnroll(userName) {
    if (!RAW) throw new Error('Ανοίξτε πρώτα την εφαρμογή.');
    const prfSalt = crypto.getRandomValues(new Uint8Array(32));
    let cred;
    try {
      cred = await navigator.credentials.create({ publicKey: {
        rp: { name: 'Πύλη Εκπαιδευτικών', id: location.hostname },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: userName || 'εκπαιδευτικός', displayName: userName || 'Εκπαιδευτικός' },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        timeout: 60000,
        extensions: { prf: { eval: { first: prfSalt } } },
      } });
    } catch (e) { throw new Error(e.name === 'NotAllowedError' ? 'Ακυρώθηκε.' : 'Η συσκευή δεν δημιούργησε κλειδί (' + e.name + ').'); }
    const ext = cred.getClientExtensionResults?.() || {};
    if (ext.prf?.enabled === false) throw new Error('Αυτή η συσκευή/browser δεν υποστηρίζει ξεκλείδωμα δεδομένων με Face ID/δακτυλικό. Χρησιμοποιήστε τον κωδικό.');
    const credId = new Uint8Array(cred.rawId);
    // σε κάποιες συσκευές το μυστικό έρχεται μόνο σε δεύτερη κλήση (get)
    let secret = ext.prf?.results?.first;
    if (!secret) secret = await bioSecret(credId, prfSalt);
    const wk = await wrapKey(secret);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wk, RAW));
    await kvSet('bio', { credId, prfSalt, iv, ct, at: Date.now() });
  },

  async bioUnlock() {
    const b = await kvGet('bio'), v = await kvGet('vault');
    if (!b || !v) throw new Error('Δεν έχει ενεργοποιηθεί.');
    const secret = await bioSecret(b.credId, b.prfSalt);
    let raw;
    try { raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.iv }, await wrapKey(secret), b.ct)); }
    catch { throw new Error('Το βιομετρικό κλειδί δεν ταιριάζει πια. Ανοίξτε με τον κωδικό και ενεργοποιήστε το ξανά.'); }
    const data = await open(await keyOf(raw), v);
    await setRaw(raw);
    return data;
  },

  /* ---------- συγχρονισμός (cloud.js) ----------
   * Στον server ανεβαίνει ακριβώς ένα «αντίγραφο ασφαλείας» (exportBackup): κρυπτογραφημένο στη συσκευή,
   * μαζί με τα τυλίγματα κωδικού/ανάκτησης ώστε μια νέα συσκευή να ανοίγει με τον κωδικό. */
  // ανοίγει αντίγραφο με το κλειδί αυτής της συσκευής· null αν το αντίγραφο έχει άλλο κλειδί
  async openWithKey(text) {
    if (!KEY) throw new Error('Η εφαρμογή είναι κλειδωμένη.');
    const f = JSON.parse(text);
    try { return await open(KEY, { iv: unb64(f.iv), ct: unb64(f.ct) }); } catch { return null; }
  },
  // κρατά τα νεότερα τυλίγματα (π.χ. αλλαγή κωδικού ή νέος κωδικός ανάκτησης στην άλλη συσκευή)
  async adoptWraps(text) {
    const f = JSON.parse(text);
    const U = w => w && { salt: unb64(w.salt), iv: unb64(w.iv), ct: unb64(w.ct), iter: w.iter, at: w.at };
    let changed = false;
    for (const k of ['pw', 'rec']) {
      const remote = U(f[k]), local = await kvGet(k);
      if (remote && (!local || (remote.at || 0) > (local.at || 0))) { await kvSet(k, remote); changed = true; }
    }
    return changed;
  },
  // η συσκευή περνά στο κλειδί του αντιγράφου (όταν οι δύο συσκευές είχαν στηθεί χωριστά)
  async adoptKeyOf(text, secret) {
    const f = JSON.parse(text);
    const U = w => w && { salt: unb64(w.salt), iv: unb64(w.iv), ct: unb64(w.ct), iter: w.iter, at: w.at };
    const r = await rawFrom(secret, { pw: U(f.pw), rec: U(f.rec) });
    if (!r) throw new Error('Λάθος κωδικός της άλλης συσκευής.');
    const data = await open(await keyOf(r.raw), { iv: unb64(f.iv), ct: unb64(f.ct) });
    await setRaw(r.raw);
    await kvDel('bio'); await kvDel('syncbase');
    if (f.pw) await kvSet('pw', U(f.pw));
    if (f.rec) await kvSet('rec', U(f.rec)); else await kvDel('rec');
    return { data, via: r.via };
  },
  // η τελευταία κοινή εκδοχή (βάση για τον τριμερή συνδυασμό), κρυπτογραφημένη
  async getSyncBase() {
    const b = await kvGet('syncbase');
    if (!b || !KEY) return null;
    try { return { rev: b.rev, data: await open(KEY, b) }; } catch { return null; }
  },
  async setSyncBase(rev, data) {
    const box = await seal(KEY, data);
    await kvSet('syncbase', { rev, ...box, at: Date.now() });
  },
  async clearSyncBase() { await kvDel('syncbase'); },

  // Αντίγραφο ασφαλείας: τα δεδομένα με το κλειδί δεδομένων, μαζί με τα «τυλίγματα» κωδικού και ανάκτησης.
  // Ανοίγει με τον κωδικό ή με τον κωδικό ανάκτησης· στη νέα συσκευή ισχύουν οι ίδιοι.
  async exportBackup(data) {
    if (!KEY) throw new Error('Η εφαρμογή είναι κλειδωμένη.');
    const box = await seal(KEY, data);
    const W = w => w && { salt: b64(w.salt), iv: b64(w.iv), ct: b64(w.ct), iter: w.iter || ITER, at: w.at };
    return JSON.stringify({ app: 'teachers-app', v: 2, pw: W(await kvGet('pw')), rec: W(await kvGet('rec')),
      iv: b64(box.iv), ct: b64(box.ct), at: new Date().toISOString() });
  },

  // διαβάζει αντίγραφο και το κάνει τα δεδομένα αυτής της συσκευής· via: 'pw' ή 'rec' (τότε χρειάζεται νέος κωδικός)
  async restoreBackup(text, secret) {
    let f;
    try { f = JSON.parse(text); } catch { throw new Error('Το αρχείο δεν είναι αντίγραφο της εφαρμογής.'); }
    if (f.app !== 'teachers-app') throw new Error('Το αρχείο δεν είναι αντίγραφο της εφαρμογής.');
    const U = w => w && { salt: unb64(w.salt), iv: unb64(w.iv), ct: unb64(w.ct), iter: w.iter, at: w.at };
    const box = { iv: unb64(f.iv), ct: unb64(f.ct) };
    const r = await rawFrom(secret, f.v >= 2 ? { pw: U(f.pw), rec: U(f.rec) } : { legacySalt: unb64(f.salt), ...box });
    if (!r) throw new Error('Λάθος κωδικός για αυτό το αντίγραφο.');
    const data = await open(await keyOf(r.raw), box);
    await setRaw(r.raw);
    await kvDel('bio'); await kvDel('syncbase');                // ανήκουν στην άλλη συσκευή/κλειδί
    if (f.v >= 2 && f.pw) await kvSet('pw', U(f.pw)); else await kvSet('pw', await wrapWith(secret, RAW));
    if (f.v >= 2 && f.rec) await kvSet('rec', U(f.rec)); else await kvDel('rec');
    await this.save(data);
    return { data, via: r.via };
  },
};

async function bioSecret(credId, prfSalt) {
  let a;
  try {
    a = await navigator.credentials.get({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: credId }],
      userVerification: 'required',
      timeout: 60000,
      extensions: { prf: { eval: { first: prfSalt } } },
    } });
  } catch (e) { throw new Error(e.name === 'NotAllowedError' ? 'Ακυρώθηκε ή δεν αναγνωρίστηκε.' : 'Σφάλμα βιομετρικού (' + e.name + ').'); }
  const r = a.getClientExtensionResults?.().prf?.results?.first;
  if (!r) throw new Error('Αυτή η συσκευή/browser δεν υποστηρίζει ξεκλείδωμα δεδομένων με Face ID/δακτυλικό. Χρησιμοποιήστε τον κωδικό.');
  return new Uint8Array(r);
}
async function wrapKey(secret) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('teachers-app/bio/v1'), info: new Uint8Array() },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
