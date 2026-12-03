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
let RAW = null;    // τα bytes του κλειδιού, μόνο όσο η εφαρμογή είναι ανοιχτή (για την ενεργοποίηση βιομετρικών)
let SALT = null;
async function setRaw(raw) { RAW = raw; KEY = await keyOf(raw); }

export const store = {
  async exists() { return !!(await kvGet('vault')); },

  async create(password, data) {
    SALT = crypto.getRandomValues(new Uint8Array(16));
    await setRaw(await deriveRaw(password, SALT));
    await kvDel('bio');            // νέος κωδικός/κλειδί: το παλιό βιομετρικό δεν ισχύει
    await this.save(data);
  },

  async unlock(password) {
    const v = await kvGet('vault');
    if (!v) throw new Error('Δεν υπάρχουν δεδομένα.');
    const raw = await deriveRaw(password, v.salt);
    try {
      const data = await open(await keyOf(raw), v);
      await setRaw(raw); SALT = v.salt;
      return data;
    } catch {
      throw new Error('Λάθος κωδικός.');
    }
  },

  async save(data) {
    if (!KEY) throw new Error('Η εφαρμογή είναι κλειδωμένη.');
    const box = await seal(KEY, data);
    await kvSet('vault', { salt: SALT, ...box, at: Date.now() });
  },

  // αλλαγή κωδικού: έλεγχος του παλιού, νέο salt/κλειδί, ξανά κρυπτογράφηση
  async changePassword(oldPw, newPw, data) {
    const v = await kvGet('vault');
    const oldKey = await deriveKey(oldPw, v.salt);
    try { await open(oldKey, v); } catch { throw new Error('Λάθος τρέχων κωδικός.'); }
    SALT = crypto.getRandomValues(new Uint8Array(16));
    await setRaw(await deriveRaw(newPw, SALT));
    await kvDel('bio');
    await this.save(data);
  },

  lock() { KEY = null; RAW = null; },
  isOpen() { return !!KEY; },

  async wipe() { KEY = null; RAW = null; await kvDel('vault'); await kvDel('bio'); },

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
    await setRaw(raw); SALT = v.salt;
    return data;
  },

  // Αντίγραφο ασφαλείας: κρυπτογραφημένο με τον ίδιο κωδικό, για μεταφορά κινητό ↔ υπολογιστή
  async exportBackup(data) {
    const box = await seal(KEY, data);
    return JSON.stringify({ app: 'teachers-app', v: 1, salt: b64(SALT), iv: b64(box.iv), ct: b64(box.ct), at: new Date().toISOString() });
  },

  async readBackup(text, password) {
    let f;
    try { f = JSON.parse(text); } catch { throw new Error('Το αρχείο δεν είναι αντίγραφο της εφαρμογής.'); }
    if (f.app !== 'teachers-app') throw new Error('Το αρχείο δεν είναι αντίγραφο της εφαρμογής.');
    const salt = unb64(f.salt);
    const key = await deriveKey(password, salt);
    try {
      return await open(key, { iv: unb64(f.iv), ct: unb64(f.ct) });
    } catch {
      throw new Error('Λάθος κωδικός για αυτό το αντίγραφο.');
    }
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
