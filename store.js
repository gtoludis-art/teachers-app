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

async function deriveKey(password, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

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
let SALT = null;

export const store = {
  async exists() { return !!(await kvGet('vault')); },

  async create(password, data) {
    SALT = crypto.getRandomValues(new Uint8Array(16));
    KEY = await deriveKey(password, SALT);
    await this.save(data);
  },

  async unlock(password) {
    const v = await kvGet('vault');
    if (!v) throw new Error('Δεν υπάρχουν δεδομένα.');
    const key = await deriveKey(password, v.salt);
    try {
      const data = await open(key, v);
      KEY = key; SALT = v.salt;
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
    KEY = await deriveKey(newPw, SALT);
    await this.save(data);
  },

  lock() { KEY = null; },
  isOpen() { return !!KEY; },

  async wipe() { KEY = null; await kvDel('vault'); },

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
