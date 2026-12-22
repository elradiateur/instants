// Caméra façon « maintenir pour filmer » : chaque appui = un clip.

const TYPES = [
  'video/mp4;codecs=avc1,mp4a', 'video/mp4',
  'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm',
];
export const typeVideo = () => TYPES.find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';

export class Camera {
  constructor(video) { this.video = video; this.flux = null; this.face = 'environment'; this.rec = null; }

  async ouvrir(face = this.face) {
    this.fermer();
    this.face = face;
    const contraintes = {
      video: { facingMode: { ideal: face }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
      audio: { echoCancellation: false, noiseSuppression: false },
    };
    try { this.flux = await navigator.mediaDevices.getUserMedia(contraintes); }
    catch (e) {
      if (e.name === 'NotAllowedError') throw new Error('Autorise la caméra et le micro pour filmer.');
      // certains téléphones refusent les contraintes : on réessaie simplement
      this.flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: face }, audio: true });
    }
    this.video.srcObject = this.flux;
    this.video.muted = true;
    this.video.classList.toggle('miroir', face === 'user');
    await this.video.play().catch(() => {});
  }

  retourner() { return this.ouvrir(this.face === 'user' ? 'environment' : 'user'); }

  // debutHorloge : fonction qui donne l'heure corrigée (ms UTC)
  demarrer(debutHorloge) {
    if (!this.flux || this.rec) return;
    const mime = typeVideo();
    const options = { videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000 };
    if (mime) options.mimeType = mime;
    const rec = new MediaRecorder(this.flux, options);
    const morceaux = [];
    rec.ondataavailable = (e) => { if (e.data?.size) morceaux.push(e.data); };
    this.debut = debutHorloge();
    this.t0 = performance.now();
    this.fin = new Promise((ok) => {
      rec.onstop = () => {
        const type = rec.mimeType || mime || 'video/webm';
        ok({ blob: new Blob(morceaux, { type }), mime: type, debut: this.debut, dureeMs: performance.now() - this.t0 });
      };
    });
    rec.start(1000);
    this.rec = rec;
  }

  get duree() { return this.rec ? performance.now() - this.t0 : 0; }

  async arreter() {
    if (!this.rec) return null;
    const rec = this.rec; this.rec = null;
    if (rec.state !== 'inactive') rec.stop();
    const r = await this.fin;
    return r.blob.size > 0 && r.dureeMs > 300 ? r : null; // un appui trop court n'est pas gardé
  }

  fermer() {
    if (this.rec) { try { this.rec.stop(); } catch (_) {} this.rec = null; }
    this.flux?.getTracks().forEach(t => t.stop());
    this.flux = null;
    this.video.srcObject = null;
  }
}

// Durée d'un fichier vidéo importé (et vérification qu'il est lisible).
export function dureeFichier(blob) {
  return new Promise((ok) => {
    const v = document.createElement('video');
    v.preload = 'metadata'; v.muted = true;
    const url = URL.createObjectURL(blob);
    const fin = (d) => { URL.revokeObjectURL(url); ok(d); };
    v.onloadedmetadata = () => {
      if (isFinite(v.duration)) return fin(v.duration * 1000);
      // vidéo sans durée inscrite (webm enregistré) : on saute à la fin pour la connaître
      v.ondurationchange = () => { if (isFinite(v.duration) && v.duration > 0) fin(v.duration * 1000); };
      v.currentTime = 1e9;
    };
    v.onerror = () => fin(0);
    setTimeout(() => fin(0), 8000);
    v.src = url;
  });
}
