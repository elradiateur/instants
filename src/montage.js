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
 * @param {{blob: Blob, mime: string}[]} clips  triés par heure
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
    const son = await aDuSon(f, entree);
    const etape = (p) => progres((i + Math.max(0, Math.min(1, p))) / clips.length * 0.95,
      `Clip ${i + 1} / ${clips.length}`);
    const ecoute = ({ progress }) => etape(progress);
    f.on('progress', ecoute);
    const video = `[0:v]scale=${L}:${H}:force_original_aspect_ratio=decrease,` +
      `pad=${L}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30,format=yuv420p[v]`;
    const args = ['-hide_banner', '-y', '-i', entree];
    if (!son) args.push('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo');
    args.push('-filter_complex', video, '-map', '[v]', '-map', son ? '0:a:0' : '1:a:0');
    if (!son) args.push('-shortest');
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
  const data = await f.readFile('film.mp4');
  for (const m of morceaux) await f.deleteFile(m);
  await f.deleteFile('liste.txt');
  await f.deleteFile('film.mp4');
  progres(1, 'Terminé');
  return new Blob([data.buffer], { type: 'video/mp4' });
}
