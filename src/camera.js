// Caméra façon « maintenir pour filmer » : chaque appui = un clip.

const TYPES = [
  'video/mp4;codecs=avc1,mp4a', 'video/mp4',
  'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm',
];
// Réglages → Qualité de tournage (Full HD par défaut)
const fullHD = () => (localStorage.getItem('instants-tournage') || 'fullhd') === 'fullhd';
export const typeVideo = () => TYPES.find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';

export class Camera {
  constructor(video) { this.video = video; this.flux = null; this.face = 'environment'; this.rec = null; this.z = 1; }

  // ----- zoom : celui de la caméra si le téléphone le donne, sinon on recadre l'image nous-mêmes -----
  preparerZoom() {
    this.z = 1; this.zNatif = null; this.video.style.transform = '';
    const piste = this.flux?.getVideoTracks()[0];
    const cap = piste?.getCapabilities?.().zoom;
    if (cap && cap.max > cap.min) this.zNatif = { min: cap.min, max: Math.min(cap.max, cap.min * 10), piste };
    this.zMax = this.zNatif ? this.zNatif.max / this.zNatif.min : 4;
  }
  zoomer(z) {
    z = Math.max(1, Math.min(this.zMax || 1, z));
    if (Math.abs(z - this.z) < 0.01) return this.z;
    this.z = z;
    if (this.zNatif) {
      const v = this.zNatif.min * z;
      if (this.zEnCours) this.zSuivant = v;
      else {
        const appliquer = (x) => {
          this.zEnCours = true;
          this.zNatif.piste.applyConstraints({ advanced: [{ zoom: x }] }).catch(() => {}).finally(() => {
            this.zEnCours = false;
            if (this.zSuivant != null) { const s = this.zSuivant; this.zSuivant = null; appliquer(s); }
          });
        };
        appliquer(v);
      }
    } else {
      this.video.style.transform = `scale(${z})${this.face === 'user' ? ' scaleX(-1)' : ''}`;
    }
    return z;
  }
  // Zoom recadré : on enregistre une image dessinée (le centre agrandi) plutôt que la caméra brute.
  fluxRecadre() {
    const v = this.video, W = v.videoWidth, H = v.videoHeight;
    const toile = document.createElement('canvas');
    if (!W || !H || !toile.captureStream) return null;
    toile.width = W; toile.height = H;
    const g = toile.getContext('2d');
    const dessiner = () => {
      if (!this.toile) return;
      const z = this.z, w = W / z, h = H / z;
      g.drawImage(v, (W - w) / 2, (H - h) / 2, w, h, 0, 0, W, H);
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(dessiner); else requestAnimationFrame(dessiner);
    };
    this.toile = toile; dessiner();
    // si le téléphone ne sait pas recopier la caméra dans une image (rien de dessiné), on filme la caméra brute
    if (videAuCentre(g, W, H)) { this.toile = null; return null; }
    const flux = toile.captureStream(30);
    this.flux.getAudioTracks().forEach(a => flux.addTrack(a));
    return flux;
  }

  async ouvrir(face = this.face) {
    this.fermer();
    this.face = face;
    const contraintes = {
      video: { facingMode: { ideal: face }, width: { ideal: fullHD() ? 1920 : 1280 }, height: { ideal: fullHD() ? 1080 : 720 }, frameRate: { ideal: 30, max: 30 } },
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
    this.preparerZoom();
  }

  // Petite image du clip prise sur la caméra elle-même (sans relire le fichier, ce que l'iPhone rate souvent).
  vignette() {
    const v = this.video, W = v.videoWidth, H = v.videoHeight;
    if (!W || !H) return null;
    const z = this.zNatif ? 1 : this.z, w = W / z, h = H / z;
    const c = document.createElement('canvas');
    c.height = 240; c.width = Math.round(240 * W / H);
    const g = c.getContext('2d');
    g.drawImage(v, (W - w) / 2, (H - h) / 2, w, h, 0, 0, c.width, c.height);
    if (videAuCentre(g, c.width, c.height)) return null;
    return c.toDataURL('image/jpeg', 0.72);
  }

  retourner() { return this.ouvrir(this.face === 'user' ? 'environment' : 'user'); }

  // debutHorloge : fonction qui donne l'heure corrigée (ms UTC)
  demarrer(debutHorloge) {
    if (!this.flux || this.rec) return;
    const mime = typeVideo();
    // débit adapté à l'image réellement obtenue (certains téléphones restent en 720p)
    const { width = 1280, height = 720 } = this.flux.getVideoTracks()[0]?.getSettings?.() || {};
    const grand = Math.max(width, height) >= 1700;
    const options = { videoBitsPerSecond: grand ? 8_000_000 : 4_000_000, audioBitsPerSecond: 160_000 };
    if (mime) options.mimeType = mime;
    let source = this.flux;
    if (!this.zNatif) { try { source = this.fluxRecadre() || this.flux; } catch (_) { source = this.flux; } }
    let rec;
    try { rec = new MediaRecorder(source, options); }
    catch (e) { this.toile = null; rec = new MediaRecorder(this.flux, options); }
    const morceaux = [];
    rec.ondataavailable = (e) => { if (e.data?.size) morceaux.push(e.data); };
    this.debut = debutHorloge();
    this.t0 = performance.now();
    this.image = null; clearTimeout(this.tImage);
    this.tImage = setTimeout(() => { try { this.image = this.vignette(); } catch (_) {} }, 300);
    this.fin = new Promise((ok) => {
      rec.onstop = () => {
        const type = rec.mimeType || mime || 'video/webm';
        clearTimeout(this.tImage);
        if (!this.image) { try { this.image = this.vignette(); } catch (_) {} }
        ok({ blob: new Blob(morceaux, { type }), mime: type, debut: this.debut, dureeMs: performance.now() - this.t0, image: this.image });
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
    this.toile = null;
    return r.blob.size > 0 && r.dureeMs > 300 ? r : null; // un appui trop court n'est pas gardé
  }

  fermer() {
    if (this.rec) { try { this.rec.stop(); } catch (_) {} this.rec = null; }
    this.toile = null;
    this.flux?.getTracks().forEach(t => t.stop());
    this.flux = null;
    this.video.srcObject = null;
  }
}

// Rien de dessiné au centre (pixel transparent) : l'image de la caméra n'a pas pu être recopiée.
function videAuCentre(g, W, H) {
  try { return g.getImageData(W >> 1, H >> 1, 1, 1).data[3] === 0; } catch (_) { return false; }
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
