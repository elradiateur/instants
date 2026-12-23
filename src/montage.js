// Montage : réencode chaque clip au même format, fabrique les transitions, puis colle le tout.
// Les clips arrivent dans l'ordre du film (heure de prise ou ordre choisi dans l'écran Montage).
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

// Transitions proposées (nom dans l'appli → effet « xfade » de ffmpeg).
export const TRANSITIONS = {
  aucune: null, fondu: 'fade', noir: 'fadeblack', blanc: 'fadewhite', glisser: 'slideleft',
  balayage: 'smoothleft', cercle: 'circleopen', zoom: 'zoomin',
};
const AU_HASARD = ['fondu', 'noir', 'glisser', 'balayage', 'cercle', 'zoom'];

// Transition réellement utilisée : « hasard » tire une transition, toujours la même pour un même raccord.
export function transitionEffective(type, graine = '') {
  if (type !== 'hasard') return TRANSITIONS[type] !== undefined ? type : 'aucune';
  let h = 0; for (const ch of graine) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return AU_HASARD[Math.abs(h) % AU_HASARD.length];
}

// rapide = léger et vite ; normale = HD ; max = Full HD, plus net mais plus long à fabriquer.
const REGLAGES = { rapide: ['ultrafast', '26'], normale: ['superfast', '21'], max: ['superfast', '21'] };
const ENCODAGE = (q) => ['-c:v', 'libx264', '-preset', REGLAGES[q][0], '-crf', REGLAGES[q][1],
  '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2'];
const AUDIO = 'aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo';
// Son accéléré ou ralenti sans changer la hauteur de la voix (atempo va de 0,5 à 2 : on enchaîne au-delà).
function tempo(v) {
  const t = [];
  while (v > 2) { t.push(2); v /= 2; }
  while (v < 0.5) { t.push(0.5); v /= 0.5; }
  t.push(v);
  return t.map(x => `atempo=${x.toFixed(4)}`).join(',');
}

/**
 * @param {{id?: string, blob: Blob, mime: string, dureeMs?: number, volume?: number, coupeDebut?: number, coupeFin?: number,
 *          transition?: string}[]} clips  dans l'ordre du film
 *   volume : 0 muet … 1 normal … 1.6 fort ; coupeDebut / coupeFin en ms dans le clip
 *   transition : effet vers le clip SUIVANT (aucune, fondu, noir, blanc, glisser, balayage, cercle, zoom)
 * @param {{format?: 'vertical'|'horizontal', qualite?: 'rapide'|'normale'|'max', dureeTransition?: number,
 *          progres?: (p:number, texte:string)=>void}} options  dureeTransition en secondes (0,7 par défaut)
 * @returns {Promise<Blob>} vidéo mp4
 *
 * Chaque clip est réencodé une seule fois, en trois morceaux : sa tête (fondue avec le clip d'avant),
 * son corps et sa queue (fondue avec le clip d'après). Les raccords sont fabriqués à part, puis tout est collé.
 */
export async function monter(clips, options = {}) {
  const progres = options.progres || (() => {});
  progres(0, 'Chargement du moteur de montage…');
  const f = await charger();
  const q = REGLAGES[options.qualite] ? options.qualite : 'normale';
  const [l, h] = { rapide: [960, 540], normale: [1280, 720], max: [1920, 1080] }[q];
  const [L, H] = options.format === 'horizontal' ? [l, h] : [h, l];
  const Td = Math.max(0.2, Math.min(2, options.dureeTransition ?? 0.7));
  const effet = (i) => i < clips.length - 1 ? TRANSITIONS[transitionEffective(clips[i].transition || 'aucune', `${clips[i].id}>${clips[i + 1].id}`)] : null;
  const vitesse = (c) => Math.max(0.25, Math.min(4, c.vitesse || 1));
  const longueur = (c) => {
    const d = c.coupeFin != null ? (c.coupeFin - (c.coupeDebut || 0)) : ((c.dureeMs || 0) - (c.coupeDebut || 0));
    return Math.max(0.2, d / 1000 / vitesse(c)); // durée dans le film (vidéo accélérée = plus courte)
  };
  const temp = [];
  const faits = []; // { i, tete, corps, queue } (noms de fichiers ou null)
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const entree = `in${i}.${extension(c.mime || c.blob.type)}`;
    await f.writeFile(entree, new Uint8Array(await c.blob.arrayBuffer()));
    const vol = c.volume ?? 1;
    const coupeDebut = Math.max(0, (c.coupeDebut || 0) / 1000);
    const dureeGardee = c.coupeFin != null ? Math.max(0.2, c.coupeFin / 1000 - coupeDebut) : null;
    const son = vol > 0 && await aDuSon(f, entree);
    // Longueur de la tête et de la queue : celle de la transition, au plus un tiers du clip.
    const D = longueur(c);
    const a = i > 0 && effet(i - 1) ? Math.min(Td, D / 3) : 0;
    const b = effet(i) && c.dureeMs ? Math.min(Td, D / 3) : 0;
    const etape = (p) => progres((i + Math.max(0, Math.min(1, p))) / clips.length * 0.88, `Clip ${i + 1} / ${clips.length}`);
    const ecoute = ({ progress }) => etape(progress);
    f.on('progress', ecoute);
    const parts = [];
    if (a) parts.push({ nom: `t${i}.mkv`, deb: 0, fin: a, role: 'tete' });
    // fin bornée à la durée connue : sinon « -shortest » laisse filer ~1 s de trop (silence ajouté aux clips muets)
    const finClip = c.dureeMs ? D : null;
    parts.push({ nom: `c${i}.mkv`, deb: a, fin: b ? D - b : finClip, role: 'corps' });
    if (b) parts.push({ nom: `q${i}.mkv`, deb: D - b, fin: finClip, role: 'queue' });
    const coupe = (x, n) => `trim=start=${x.deb.toFixed(3)}${x.fin != null ? `:end=${x.fin.toFixed(3)}` : ''},setpts=PTS-STARTPTS[${n}]`;
    const acoupe = (x, n) => `atrim=start=${x.deb.toFixed(3)}${x.fin != null ? `:end=${x.fin.toFixed(3)}` : ''},asetpts=PTS-STARTPTS[${n}]`;
    const k = parts.length;
    // zoom dans l'image (c.cadre = { z, x, y }, x et y de -1 à 1 = où l'on regarde)
    const cz = c.cadre && c.cadre.z > 1.01 ? c.cadre : null;
    const recadre = cz ? `crop=w=iw/${cz.z.toFixed(3)}:h=ih/${cz.z.toFixed(3)}:x=(iw-ow)*${((1 + (cz.x || 0)) / 2).toFixed(3)}:y=(ih-oh)*${((1 + (cz.y || 0)) / 2).toFixed(3)},` : '';
    // vitesse (c.vitesse : 0,5 = ralenti, 2 = deux fois plus vite) et rotation (c.rotation : 90, 180, 270 dans le sens des aiguilles)
    const v = vitesse(c), r = ((c.rotation || 0) % 360 + 360) % 360;
    const accel = Math.abs(v - 1) > 0.01 ? `setpts=(PTS-STARTPTS)/${v.toFixed(3)},` : '';
    const tourne = { 90: 'transpose=1,', 180: 'hflip,vflip,', 270: 'transpose=2,' }[r] || '';
    let filtre = `[0:v]${accel}${tourne}${recadre}scale=${L}:${H}:force_original_aspect_ratio=decrease${q === 'rapide' ? '' : ':flags=lanczos'},` +
      `pad=${L}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS` +
      (finClip ? ',tpad=stop_mode=clone:stop_duration=1' : '') + // dernière image tenue si la vidéo finit un peu avant sa durée
      (k > 1 ? `,split=${k}${parts.map((_, j) => `[vs${j}]`).join('')}` : '[vs0]');
    filtre += ';' + parts.map((x, j) => `[vs${j}]` + coupe(x, `v${j}`)).join(';');
    const sourceSon = son ? '[0:a]' : '[1:a]';
    filtre += `;${sourceSon}${AUDIO},${son && accel ? tempo(v) + ',' : ''}volume=${son ? vol.toFixed(2) : '0'}` + (vol > 1 ? ',alimiter=limit=0.95' : '') +
      ',asetpts=PTS-STARTPTS' + (finClip ? ',apad' : '') + (k > 1 ? `,asplit=${k}${parts.map((_, j) => `[as${j}]`).join('')}` : '[as0]');
    filtre += ';' + parts.map((x, j) => `[as${j}]` + acoupe(x, `a${j}`)).join(';');
    const args = ['-hide_banner', '-y'];
    if (coupeDebut > 0.05) args.push('-ss', coupeDebut.toFixed(3));
    if (dureeGardee) args.push('-t', dureeGardee.toFixed(3));
    args.push('-i', entree);
    if (!son) args.push('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo');
    args.push('-filter_complex', filtre);
    parts.forEach((x, j) => args.push('-map', `[v${j}]`, '-map', `[a${j}]`, ...ENCODAGE(q), '-shortest', x.nom));
    journal = [];
    const code = await f.exec(args);
    f.off('progress', ecoute);
    await f.deleteFile(entree);
    if (code !== 0) {
      console.warn('Clip ignoré', i, journal.slice(-15).join('\n'));
      for (const x of parts) try { await f.deleteFile(x.nom); } catch (_) {}
      continue; // un clip illisible ne bloque pas tout le film
    }
    const fait = { i, tete: null, corps: null, queue: null };
    for (const x of parts) {
      temp.push(x.nom);
      const d = await duree(f, x.nom);
      if (d > 0.05) fait[x.role] = { nom: x.nom, d };
    }
    if (fait.tete || fait.corps || fait.queue) faits.push(fait);
  }
  if (!faits.length) throw new Error('Aucun clip n’a pu être monté.');

  // Raccords : la queue d'un clip se fond dans la tête du suivant.
  const morceaux = [];
  for (let j = 0; j < faits.length; j++) {
    const x = faits[j], y = faits[j + 1];
    if (x.tete && !(j > 0 && faits[j - 1].fondu)) morceaux.push(x.tete.nom);
    if (x.corps) morceaux.push(x.corps.nom);
    const e = y && y.i === x.i + 1 && x.queue && y.tete ? effet(x.i) : null;
    if (!e) { if (x.queue) morceaux.push(x.queue.nom); continue; }
    progres(0.88 + (j + 1) / faits.length * 0.08, `Transitions ${j + 1} / ${faits.length - 1}`);
    const T = Math.min(x.queue.d, y.tete.d) - 0.04;
    const decalage = Math.max(0, x.queue.d - T);
    const nom = `r${j}.mkv`;
    journal = [];
    const code = T < 0.15 ? 1 : await f.exec(['-hide_banner', '-y', '-i', x.queue.nom, '-i', y.tete.nom, '-filter_complex',
      `[0:v]settb=AVTB,fps=30[x0];[1:v]settb=AVTB,fps=30[x1];[x0][x1]xfade=transition=${e}:duration=${T.toFixed(3)}:offset=${decalage.toFixed(3)}[v];` +
      `[0:a][1:a]acrossfade=d=${T.toFixed(3)}:c1=tri:c2=tri[a]`,
      '-map', '[v]', '-map', '[a]', ...ENCODAGE(q), nom]);
    if (code !== 0) {
      console.warn('Transition ratée, simple collage', journal.slice(-8).join('\n'));
      morceaux.push(x.queue.nom);
      continue;
    }
    temp.push(nom);
    morceaux.push(nom);
    x.fondu = true; // la tête du clip suivant est déjà dans le raccord
  }

  progres(0.96, 'Assemblage…');
  await f.writeFile('liste.txt', new TextEncoder().encode(morceaux.map(m => `file '${m}'`).join('\n')));
  journal = [];
  const code = await f.exec(['-hide_banner', '-y', '-f', 'concat', '-safe', '0', '-i', 'liste.txt',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', 'film.mp4']);
  for (const m of temp) try { await f.deleteFile(m); } catch (_) {}
  await f.deleteFile('liste.txt');
  if (code !== 0) throw new Error('Assemblage impossible : ' + journal.slice(-5).join(' '));
  let sortie = 'film.mp4';
  if (options.musique?.blob) {
    progres(0.97, 'Ajout de la musique…');
    sortie = await ajouterMusique(f, 'film.mp4', options.musique, options.modeMusique || 'melange', options.volumeMusique ?? 0.3, options.passages, options.zonesMusique);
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
 * Place la musique en un ou plusieurs passages dans le film.
 * passages : [{ debut, fin, depuis, fondEntree, fondSortie }] en secondes ; debut / fin dans le film,
 *   depuis = où commence la chanson ; null → la chanson du début à la fin du film (fondu de sortie de 2,5 s).
 * mode 'melange' : on entend encore les voix ; 'remplacer' : le son des vidéos s'efface pendant les passages.
 * Seul le son est réencodé (l'image est copiée telle quelle, donc c'est rapide).
 */
export function passagesNets(passages, D) {
  const ps = (passages?.length ? passages : [{ debut: 0, fin: D, depuis: 0, fondEntree: 0.4, fondSortie: Math.min(2.5, D / 3) }])
    .map(x => ({ ...x, debut: Math.max(0, x.debut), fin: Math.min(D, x.fin ?? D) }))
    .filter(x => x.fin - x.debut >= 0.2)
    .map(x => {
      const l = x.fin - x.debut;
      let fe = Math.max(0, x.fondEntree || 0), fs = Math.max(0, x.fondSortie || 0);
      if (fe + fs > l) { const k = l / (fe + fs); fe *= k; fs *= k; }
      return { ...x, depuis: Math.max(0, x.depuis || 0), fondEntree: fe, fondSortie: fs };
    });
  return ps;
}

// Gain du son des vidéos en mode « musique seule » : 0 pendant un passage, avec les mêmes fondus.
export function expressionEfface(ps, zones = null) {
  const termes = ps.map(x => `clip((t-${x.debut.toFixed(3)})/${Math.max(0.05, x.fondEntree).toFixed(3)},0,1)*clip((${x.fin.toFixed(3)}-t)/${Math.max(0.05, x.fondSortie).toFixed(3)},0,1)`);
  return `1-min(1,${termes.join('+') || '0'})` + (zones ? `*min(1,${zones})` : '');
}
// Musique montée / baissée pendant certains clips : 1 + Σ (v−1)·[t dans la zone].
export function expressionZones(zones) {
  return zones?.length ? `(1${zones.map(z => `+${(z.v - 1).toFixed(3)}*between(t,${z.debut.toFixed(3)},${z.fin.toFixed(3)})`).join('')})` : null;
}

async function ajouterMusique(f, film, musique, mode, volumeMusique = 0.3, passages = null, zones = null) {
  const nom = 'musique.' + extAudio(musique.nom, musique.blob.type);
  await f.writeFile(nom, new Uint8Array(await musique.blob.arrayBuffer()));
  const D = await duree(f, film);
  if (!D) throw new Error('Durée du film illisible.');
  const ps = passagesNets(passages, D);
  if (!ps.length) { await f.deleteFile(nom); return film; }
  const n = ps.length;
  let filtre = `[1:a]${AUDIO_MIX}` + (n > 1 ? `,asplit=${n}${ps.map((_, k) => `[m${k}]`).join('')}` : '[m0]');
  ps.forEach((x, k) => {
    const l = x.fin - x.debut;
    filtre += `;[m${k}]atrim=start=${x.depuis.toFixed(3)}:end=${(x.depuis + l).toFixed(3)},asetpts=PTS-STARTPTS` +
      (x.fondEntree > 0.01 ? `,afade=t=in:st=0:d=${x.fondEntree.toFixed(3)}` : '') +
      (x.fondSortie > 0.01 ? `,afade=t=out:st=${(l - x.fondSortie).toFixed(3)}:d=${x.fondSortie.toFixed(3)}` : '') +
      `,adelay=delays=${Math.round(x.debut * 1000)}:all=1,volume=${(volumeMusique * (x.volume ?? 1)).toFixed(3)}[p${k}]`;
  });
  filtre += n > 1 ? `;${ps.map((_, k) => `[p${k}]`).join('')}amix=inputs=${n}:duration=longest:dropout_transition=0:normalize=0[bus]` : ';[p0]anull[bus]';
  const ez = expressionZones(zones);
  if (ez) filtre += `;[bus]volume='${ez}':eval=frame[busz]`;
  const efface = mode === 'remplacer' ? `,volume='${expressionEfface(ps, ez)}':eval=frame` : '';
  filtre += `;[0:a]${AUDIO_MIX}${efface}[v];[v][${ez ? 'busz' : 'bus'}]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[a]`;
  journal = [];
  const code = await f.exec(['-hide_banner', '-y', '-i', film, '-stream_loop', '-1', '-i', nom,
    '-filter_complex', filtre, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k',
    '-t', D.toFixed(3), '-movflags', '+faststart', 'avec_musique.mp4']);
  await f.deleteFile(nom);
  if (code !== 0) throw new Error('Musique illisible : ' + journal.slice(-4).join(' '));
  return 'avec_musique.mp4';
}
const AUDIO_MIX = 'aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo';

// Quand on quitte l'appli pendant un montage : on coupe ffmpeg (sinon il continue à vider la batterie).
export function arreterMoteur() {
  if (!ffmpeg) return false;
  try { ffmpeg.terminate(); } catch (_) {}
  ffmpeg = null;
  return true;
}

// Pour les tests : expose le moteur.
export async function _moteur() { return charger(); }
