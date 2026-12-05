// Εσωτερική ψηφιακή υπογραφή (ECDSA P-256 / SHA-256) για αιτήσεις αδειών και βαθμολογίες.
// Το ιδιωτικό κλειδί μένει στα κρυπτογραφημένα δεδομένα του χρήστη (περνά στις συσκευές του με τον συγχρονισμό)·
// το δημόσιο καταχωρείται στην Πύλη, δεμένο με τον λογαριασμό του. Ο παραλήπτης ελέγχει ποιος υπέγραψε
// και ότι τίποτα δεν άλλαξε μετά την υπογραφή. Δεν είναι «εγκεκριμένη» υπογραφή του Δημοσίου.
import { portalApi } from './portal.js';

const ALG = { name: 'ECDSA', namedCurve: 'P-256' }, SA = { name: 'ECDSA', hash: 'SHA-256' };
const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
/** Σταθερή μορφή JSON (ταξινομημένα κλειδιά) για να υπογράφεται/ελέγχεται πάντα το ίδιο κείμενο */
export const canon = v => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']'
  : v && typeof v === 'object' ? '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
  : JSON.stringify(v ?? null);

let registered = '';
/** Δημιουργεί (μία φορά) το κλειδί υπογραφής και καταχωρεί το δημόσιο στην Πύλη */
export async function ensureSigKey(S, persist) {
  if (!S.sig?.priv) {
    const kp = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
    const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const p = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
    S.sig = { pub: p, priv: await crypto.subtle.exportKey('jwk', kp.privateKey), kid: hex(await crypto.subtle.digest('SHA-256', enc.encode(canon(p)))).slice(0, 24), at: new Date().toISOString() };
    await persist();
  }
  if (registered !== S.sig.kid) {   // χωρίς σύνδεση: υπογράφει κανονικά και καταχωρεί το κλειδί την επόμενη φορά
    try { await portalApi(S, 'sig_key_set', { method: 'POST', body: { kid: S.sig.kid, pub: JSON.stringify(S.sig.pub) } }); registered = S.sig.kid; } catch { /* */ }
  }
  return S.sig;
}

/** Επιστρέφει το έγγραφο με υπογραφή: { ...payload, sig: { kid, at, s } } */
export async function sign(S, persist, payload) {
  const k = await ensureSigKey(S, persist);
  const at = new Date().toISOString();
  const key = await crypto.subtle.importKey('jwk', k.priv, ALG, false, ['sign']);
  const s = await crypto.subtle.sign(SA, key, enc.encode(canon({ ...payload, sig: undefined, sigAt: at })));
  return { ...payload, sig: { kid: k.kid, at, s: b64(s) } };
}

const keys = new Map();
/** Έλεγχος: { st: 'ok' | 'bad' | 'none' | 'unknown', name, at } — uid: ο αποστολέας κατά την Πύλη */
export async function verify(S, uid, doc) {
  if (!doc?.sig?.s) return { st: 'none' };
  const id = uid + '|' + doc.sig.kid;
  if (!keys.has(id)) { try { keys.set(id, await portalApi(S, `sig_key&u=${encodeURIComponent(uid)}&kid=${encodeURIComponent(doc.sig.kid)}`)); } catch { return { st: 'unknown' }; } }
  const K = keys.get(id);
  if (!K?.pub) return { st: 'bad' };   // το κλειδί δεν ανήκει στον αποστολέα
  try {
    const key = await crypto.subtle.importKey('jwk', JSON.parse(K.pub), ALG, false, ['verify']);
    const ok = await crypto.subtle.verify(SA, key, unb64(doc.sig.s), enc.encode(canon({ ...doc, sig: undefined, sigAt: doc.sig.at })));
    return { st: ok ? 'ok' : 'bad', name: K.name, at: doc.sig.at, fp: ok ? await fingerprint(doc) : '' };
  } catch { return { st: 'bad', name: K.name }; }
}

/** Μικρή ένδειξη για τις λίστες */
export function sigBadge(v) {
  if (!v) return '';
  const t = v.at ? new Date(v.at).toLocaleString('el-GR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  return {
    ok: `<span class="okc small" title="Ψηφιακή υπογραφή εντός εφαρμογής: ο υπογράφων και το περιεχόμενο επαληθεύτηκαν">✓ Υπογεγραμμένη από ${v.name ? v.name.replace(/[<>&"]/g, '') : '—'}${t ? ' · ' + t : ''}${v.fp ? ` · αποτύπωμα <span style="font-family:ui-monospace,monospace">${v.fp}</span>` : ''}</span>`,
    bad: '<span class="small" style="color:var(--err);font-weight:600" title="Το περιεχόμενο άλλαξε μετά την υπογραφή ή η υπογραφή δεν ανήκει στον αποστολέα">✗ Η υπογραφή ΔΕΝ επαληθεύεται</span>',
    none: '<span class="muted small">χωρίς ψηφιακή υπογραφή</span>',
    unknown: '<span class="warnc small">Η υπογραφή δεν ελέγχθηκε (χωρίς σύνδεση;)</span>',
  }[v.st] || '';
}

/** Αποτύπωμα του περιεχομένου (SHA-256, χωρίς την υπογραφή και την ώρα της): ίδιο περιεχόμενο → ίδιο αποτύπωμα,
 *  ώστε το χαρτί και ο φάκελος που στάλθηκε να συγκρίνονται. Μορφή XXXX-XXXX-XXXX-XXXX */
export async function fingerprint(doc) {
  const d = hex(await crypto.subtle.digest('SHA-256', enc.encode(canon({ ...doc, sig: undefined })))).slice(0, 16).toUpperCase();
  return d.match(/.{4}/g).join('-');
}
