// Montage : réencode chaque clip au même format puis les colle bout à bout.
// Les clips arrivent déjà triés par heure de début.
import { FFmpeg } from '@ffmpeg/ffmpeg';

let ffmpeg = null;
let journal = [];

async function charger() {
  if (ffmpeg) return ffmpeg;
  const f = new FFmpeg();
  f.on('log', ({ message }) => { journal.push(message); if (journal.length > 400) journal.shift(); });
  const base = new URL(import.meta.env.BASE_URL + 'ffmpeg/', location.href).href;
  await f.load({ coreURL: base + 'ffmpeg-core.js', wasmURL: base + 'ffmpeg-core.wasm' });
  ffmpeg = f;
  return f;
}

function extension(mime) {
  if (/mp4|quicktime/.test(mime)) return 'mp4';
  if (/webm/.test(mime)) return 'webm';
  if (/matroska/.test(mime)) return 'mkv';
  return 'bin';
}

// Le clip a-t-il une piste son ? (lecture du journal de ffmpeg -i)
async function aDuSon(f, fichier) {
  journal = [];
  try { await f.exec(['-hide_banner', '-i', fichier]); } catch (_) { /* ffmpeg -i sort en erreur : normal */ }
  return journal.some(l => /Stream #.*Audio:/.test(l));
}

/**
 * @param {{blob: Blob, mime: string, volume?: number, coupeDebut?: number, coupeFin?: number}[]} clips  triés par heure
 *   volume : 0 muet … 1 normal … 1.6 fort ; coupeDebut / coupeFin en ms dans le clip
 * @param {{format: 'vertical'|'horizontal', qualite?: 'normale'|'rapide', progres?: (p:number, texte:string)=>void}} options
 * @returns {Promise<Blob>} vidéo mp4
 */
export async function monter(clips, options = {}) {
  const progres = options.progres || (() => {});
  progres(0, 'Chargement du moteur de montage…');
  const f = await charger();
  const rapide = options.qualite === 'rapide';
  const [L, H] = options.format === 'horizontal'
    ? (rapide ? [960, 540] : [1280, 720])
    : (rapide ? [540, 960] : [720, 1280]);
  const morceaux = [];
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const entree = `in${i}.${extension(c.mime || c.blob.type)}`;
    const sortie = `n${i}.mp4`;
    await f.writeFile(entree, new Uint8Array(await c.blob.arrayBuffer()));
    // Réglages de montage du clip : volume (0 = muet) et coupe du début / de la fin.
    const vol = c.volume ?? 1;
    const coupeDebut = Math.max(0, (c.coupeDebut || 0) / 1000);
    const coupeFin = c.coupeFin != null ? c.coupeFin / 1000 : null;
    const dureeGardee = coupeFin != null ? Math.max(0.2, coupeFin - coupeDebut) : null;
    const son = vol > 0 && await aDuSon(f, entree);
    const etape = (p) => progres((i + Math.max(0, Math.min(1, p))) / clips.length * 0.95,
      `Clip ${i + 1} / ${clips.length}`);
    const ecoute = ({ progress }) => etape(progress);
    f.on('progress', ecoute);
    let filtre = `[0:v]scale=${L}:${H}:force_original_aspect_ratio=decrease,` +
      `pad=${L}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30,format=yuv420p[v]`;
    if (son) filtre += `;[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${vol.toFixed(2)}` +
      (vol > 1 ? ',alimiter=limit=0.95' : '') + '[a]';
    const args = ['-hide_banner', '-y'];
    if (coupeDebut > 0.05) args.push('-ss', coupeDebut.toFixed(3));
    args.push('-i', entree);
    if (!son) args.push('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo');
    args.push('-filter_complex', filtre, '-map', '[v]', '-map', son ? '[a]' : '1:a:0');
    if (!son) args.push('-shortest');
    if (dureeGardee) args.push('-t', dureeGardee.toFixed(3));
    args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', rapide ? '28' : '24',
      '-profile:v', 'high', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
      '-video_track_timescale', '15360', '-movflags', '+faststart', sortie);
    journal = [];
    const code = await f.exec(args);
    f.off('progress', ecoute);
    await f.deleteFile(entree);
    if (code !== 0) {
      console.warn('Clip ignoré', i, journal.slice(-15).join('\n'));
      continue; // un clip illisible ne bloque pas tout le film
    }
    morceaux.push(sortie);
  }
  if (!morceaux.length) throw new Error('Aucun clip n’a pu être monté.');
  progres(0.96, 'Assemblage…');
  await f.writeFile('liste.txt', new TextEncoder().encode(morceaux.map(m => `file '${m}'`).join('\n')));
  journal = [];
  const code = await f.exec(['-hide_banner', '-y', '-f', 'concat', '-safe', '0', '-i', 'liste.txt',
    '-c', 'copy', '-movflags', '+faststart', 'film.mp4']);
  if (code !== 0) throw new Error('Assemblage impossible : ' + journal.slice(-5).join(' '));
  for (const m of morceaux) await f.deleteFile(m);
  await f.deleteFile('liste.txt');
  let sortie = 'film.mp4';
  if (options.musique?.blob) {
    progres(0.97, 'Ajout de la musique…');
    sortie = await ajouterMusique(f, 'film.mp4', options.musique, options.modeMusique || 'melange', options.volumeMusique ?? 0.3);
  }
  const data = await f.readFile(sortie);
  await f.deleteFile('film.mp4');
  if (sortie !== 'film.mp4') await f.deleteFile(sortie);
  progres(1, 'Terminé');
  return new Blob([data.buffer], { type: 'video/mp4' });
}

// Durée d'un fichier (en secondes) lue dans le journal de ffmpeg.
async function duree(f, fichier) {
  journal = [];
  try { await f.exec(['-hide_banner', '-i', fichier]); } catch (_) {}
  const l = journal.find(x => /Duration: \d/.test(x));
  const m = l && l.match(/Duration: (\d+):(\d+):([\d.]+)/);
  return m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : 0;
}

function extAudio(nom, mime) {
  const e = (nom || '').split('.').pop().toLowerCase();
  if (/^(mp3|m4a|aac|wav|ogg|opus|flac|mp4|webm)$/.test(e)) return e;
  if (/mpeg|mp3/.test(mime)) return 'mp3';
  if (/mp4|m4a|aac/.test(mime)) return 'm4a';
  if (/wav/.test(mime)) return 'wav';
  if (/ogg|opus/.test(mime)) return 'ogg';
  return 'mp3';
}

/**
 * Pose une musique sous le film : bouclée si elle est trop courte, coupée à la fin du film avec un fondu.
 * mode 'melange' : on entend encore les voix ; 'remplacer' : musique seule.
 * Seul le son est réencodé (l'image est copiée telle quelle, donc c'est rapide).
 */
async function ajouterMusique(f, film, musique, mode, volumeMusique = 0.3) {
  const nom = 'musique.' + extAudio(musique.nom, musique.blob.type);
  await f.writeFile(nom, new Uint8Array(await musique.blob.arrayBuffer()));
  const D = await duree(f, film);
  if (!D) throw new Error('Durée du film illisible.');
  const fondu = Math.min(2.5, D / 3);
  const zic = `[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${D.toFixed(3)},asetpts=PTS-STARTPTS,` +
    `afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(0, D - fondu).toFixed(3)}:d=${fondu.toFixed(3)}`;
  const filtre = mode === 'remplacer'
    ? `${zic},volume=1.0[a]`
    : `${zic},volume=${volumeMusique.toFixed(2)}[m];[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=1.0[v];` +
      `[v][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[a]`;
  journal = [];
  const code = await f.exec(['-hide_banner', '-y', '-i', film, '-stream_loop', '-1', '-i', nom,
    '-filter_complex', filtre, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k',
    '-t', D.toFixed(3), '-movflags', '+faststart', 'avec_musique.mp4']);
  await f.deleteFile(nom);
  if (code !== 0) throw new Error('Musique illisible : ' + journal.slice(-4).join(' '));
  return 'avec_musique.mp4';
}

// Pour les tests : expose le moteur.
export async function _moteur() { return charger(); }
