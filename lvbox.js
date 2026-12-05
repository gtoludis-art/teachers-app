// Αίτηση άδειας προς τη Διεύθυνση σε «κλειστό φάκελο»: κρυπτογράφηση στη συσκευή του εκπαιδευτικού
// με τα δημόσια κλειδιά Διευθυντή/Υποδιευθυντών (RSA-OAEP 2048 + AES-GCM 256). Η Πύλη δεν μπορεί να τον ανοίξει.
// Το ιδιωτικό κλειδί της Διεύθυνσης μένει στα δεδομένα της εφαρμογής της (κρυπτογραφημένα· περνά στις άλλες συσκευές της με τον συγχρονισμό).
import { portalApi } from './portal.js';

const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };
const b64 = buf => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const enc = new TextEncoder(), dec = new TextDecoder();
let keySent = '';

/** Διεύθυνση: δημιουργεί (μία φορά) το ζεύγος κλειδιών και στέλνει το δημόσιο στην Πύλη */
export async function ensureDirKey(S, persist) {
  const lv = (S.leave ||= { profile: {}, requests: [], decisions: [], decSettings: {} });
  if (!lv.dirKey) {
    const kp = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
    lv.dirKey = { pub: await crypto.subtle.exportKey('jwk', kp.publicKey), priv: await crypto.subtle.exportKey('jwk', kp.privateKey), at: new Date().toISOString() };
    await persist();
  }
  const pub = JSON.stringify(lv.dirKey.pub);
  if (keySent !== pub) { await portalApi(S, 'leave_key_set', { method: 'POST', body: { pub } }); keySent = pub; }
}

/** Εκπαιδευτικός: κλειστός φάκελος με την αίτηση, για όλους της Διεύθυνσης που έχουν κλειδί */
export async function sealBox(S, payload) {
  const { keys } = await portalApi(S, 'leave_keys');
  if (!keys?.length) throw new Error('Η Διεύθυνση δεν έχει ενεργοποιήσει ακόμη την παραλαβή αιτήσεων από την εφαρμογή. Τυπώστε την αίτηση με το QR.');
  const raw = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(JSON.stringify(payload)));
  const wk = {};
  for (const x of keys) {
    const pk = await crypto.subtle.importKey('jwk', JSON.parse(x.pub), RSA, false, ['encrypt']);
    wk[x.u] = b64(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pk, raw));
  }
  return JSON.stringify({ v: 1, iv: b64(iv), ct: b64(ct), keys: wk });
}

/** Διεύθυνση: ανοίγει φάκελο με το ιδιωτικό της κλειδί (null αν δεν είναι για αυτό το κλειδί) */
export async function openBox(S, box) {
  const priv = S.leave?.dirKey?.priv; if (!priv) return null;
  const pk = await crypto.subtle.importKey('jwk', priv, RSA, false, ['decrypt']);
  const f = JSON.parse(box);
  for (const w of Object.values(f.keys || {})) {
    try {
      const raw = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, pk, unb64(w));
      const k = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
      return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, k, unb64(f.ct))));
    } catch { /* άλλο κλειδί */ }
  }
  return null;
}
