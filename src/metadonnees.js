// Heure de prise inscrite dans une vidéo MP4 / MOV (iPhone, Android, la plupart des appareils photo).
// On ne lit que les en-têtes : quelques Ko, même pour un gros fichier.
//  - iPhone : « com.apple.quicktime.creationdate » = début de la prise, avec le fuseau horaire.
//  - Android et les autres : la date du film (mvhd), écrite quand l'enregistrement s'arrête = fin de la prise.

const EPOQUE_1904 = Date.UTC(1904, 0, 1);
const texte = (dv, a, n) => { let s = ''; for (let i = 0; i < n && a + i < dv.byteLength; i++) s += String.fromCharCode(dv.getUint8(a + i)); return s; };
const utf8 = (dv, a, n) => new TextDecoder().decode(new Uint8Array(dv.buffer, dv.byteOffset + a, Math.max(0, Math.min(n, dv.byteLength - a))));

function taille(dv, a) {
  let t = dv.getUint32(a), e = 8;
  if (t === 1) { t = Number(dv.getBigUint64(a + 8)); e = 16; }
  return { t, e };
}

// Parcourt les boîtes filles entre a et b.
function enfants(dv, a, b, f) {
  for (let p = a; p + 8 <= b;) {
    const { t, e } = taille(dv, p);
    const fin = t === 0 ? b : p + t;
    if (t !== 0 && t < 8 || fin > b) return;
    f(texte(dv, p + 4, 4), p, p + e, fin);
    p = fin;
  }
}

function lireMeta(dv, a, b, res) {
  // « meta » : boîte simple chez QuickTime, boîte avec version chez ISO : on regarde où commence « hdlr ».
  const debut = texte(dv, a + 4, 4) === 'hdlr' ? a : a + 4;
  const cles = [];
  let ilst = null;
  enfants(dv, debut, b, (type, p, c, fin) => {
    if (type === 'keys') {
      const n = dv.getUint32(c + 4);
      let q = c + 8;
      for (let i = 1; i <= n && q + 8 <= fin; i++) { const k = dv.getUint32(q); cles[i] = utf8(dv, q + 8, k - 8); q += k; }
    } else if (type === 'ilst') ilst = [c, fin];
  });
  if (!ilst) return;
  enfants(dv, ilst[0], ilst[1], (_, p, c, fin) => {
    const nom = cles[dv.getUint32(p + 4)];
    if (nom !== 'com.apple.quicktime.creationdate') return;
    enfants(dv, c, fin, (t, _p, d, f2) => { if (t === 'data') res.apple = utf8(dv, d + 8, f2 - d - 8).replace(/\0/g, '').trim(); });
  });
}

function lireMoov(dv, a, b, res) {
  enfants(dv, a, b, (type, p, c, fin) => {
    if (type === 'mvhd') {
      const v = dv.getUint8(c);
      const s = v === 1 ? Number(dv.getBigUint64(c + 4)) : dv.getUint32(c + 4);
      if (s > 0) res.mvhd = EPOQUE_1904 + s * 1000;
    } else if (type === 'meta') lireMeta(dv, c, fin, res);
    else if (type === 'udta') lireMoov(dv, c, fin, res);
  });
}

// Date ISO d'Apple : « 2026-12-22T18:03:12+0100 » → millisecondes.
function dateApple(s) {
  if (!s) return null;
  const t = Date.parse(s.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
  return Number.isFinite(t) ? t : null;
}

const plausible = (t) => t && t > Date.UTC(2000, 0, 1) && t < Date.now() + 2 * 864e5;

/** Renvoie { debut, source: 'iphone' | 'video' } ou null si la vidéo ne dit rien d'utilisable. */
export async function heureDePrise(blob, dureeMs) {
  try {
    let pos = 0, moov = null;
    for (let k = 0; k < 400 && pos + 8 <= blob.size; k++) {
      const dv = new DataView(await blob.slice(pos, pos + 16).arrayBuffer());
      const { t } = taille(dv, 0);
      const type = texte(dv, 4, 4);
      const longueur = t === 0 ? blob.size - pos : t;
      if (longueur < 8) break;
      if (type === 'moov') { moov = { pos, longueur }; break; }
      pos += longueur;
    }
    if (!moov || moov.longueur > 40e6) return null;
    const dv = new DataView(await blob.slice(moov.pos, moov.pos + moov.longueur).arrayBuffer());
    const res = {};
    lireMoov(dv, taille(dv, 0).e, dv.byteLength, res);
    const apple = dateApple(res.apple);
    if (plausible(apple)) return { debut: apple, source: 'iphone' };
    if (plausible(res.mvhd)) return { debut: res.mvhd - (dureeMs || 0), source: 'video' };
  } catch (e) { console.warn('métadonnées', e); }
  return null;
}
