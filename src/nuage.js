// Partage en ligne (Supabase) : projets communs, envoi et réception des clips.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_CLE } from './config.js';
import { reglages, clips as clipsLocaux, projets as projetsLocaux, suivre, uuid } from './stockage.js';

let sb = null;
let ecart = 0; // heure serveur - heure du téléphone (ms)

export async function configuration() {
  return {
    url: SUPABASE_URL || await reglages.lire('supabaseUrl', ''),
    cle: SUPABASE_CLE || await reglages.lire('supabaseCle', ''),
    integree: !!(SUPABASE_URL && SUPABASE_CLE),
  };
}

export const actif = () => !!sb;
export const monId = async () => (await sb?.auth.getSession())?.data.session?.user.id ?? null;

export async function demarrer() {
  const { url, cle } = await configuration();
  if (!url || !cle) { sb = null; return false; }
  sb = createClient(url, cle, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'instants-auth' } });
  const { data } = await sb.auth.getSession();
  if (!data.session) {
    const { error } = await sb.auth.signInAnonymously();
    if (error) { sb = null; throw new Error('Connexion impossible : ' + error.message); }
  }
  synchroniserHorloge();
  return true;
}

// Corrige l'horloge du téléphone avec celle du serveur, pour trier les clips de tout le monde.
export async function synchroniserHorloge() {
  if (!sb) return;
  try {
    const t0 = Date.now();
    const { data, error } = await sb.rpc('heure_serveur');
    const t1 = Date.now();
    if (error || !data) return;
    if (t1 - t0 > 3000) return; // réseau trop lent : mesure peu fiable
    ecart = new Date(data).getTime() - (t0 + t1) / 2;
    await reglages.ecrire('ecartHorloge', ecart);
  } catch (_) {}
}
export async function chargerEcart() { ecart = await reglages.lire('ecartHorloge', 0); }
export const maintenant = () => Date.now() + ecart;

function erreur(e) {
  const m = e?.message || String(e);
  if (/code inconnu/.test(m)) return new Error('Ce code ne correspond à aucun projet.');
  if (/Failed to fetch|NetworkError|network/i.test(m)) return new Error('Pas de connexion internet.');
  return new Error(m);
}

export async function creerProjet(nom, prenom) {
  const { data, error } = await sb.rpc('creer_projet', { p_nom: nom, p_prenom: prenom });
  if (error) throw erreur(error);
  return data;
}

export async function rejoindre(code, prenom) {
  const { data, error } = await sb.rpc('rejoindre_projet', { p_code: code, p_prenom: prenom });
  if (error) throw erreur(error);
  return data;
}

export async function membres(projetId) {
  const { data, error } = await sb.from('membres').select('prenom,user_id').eq('projet_id', projetId);
  if (error) throw erreur(error);
  return data;
}

function ext(mime) { return /mp4|quicktime/.test(mime) ? 'mp4' : /webm/.test(mime) ? 'webm' : 'bin'; }

// Envoie un clip local. Le clip reste sur le téléphone même après l'envoi.
export async function envoyer(clip) {
  const chemin = `${clip.projetId}/${clip.id}.${ext(clip.mime)}`;
  const { error: e1 } = await sb.storage.from('clips').upload(chemin, clip.blob,
    { contentType: clip.mime.split(';')[0], upsert: false });
  if (e1 && !/exists|Duplicate/i.test(e1.message)) throw erreur(e1);
  const { error: e2 } = await sb.from('clips').upsert({
    id: clip.id, projet_id: clip.projetId, auteur: clip.auteur, debut: new Date(clip.debut).toISOString(),
    duree_ms: Math.round(clip.dureeMs), chemin, mime: clip.mime, taille: clip.taille, heure_approx: !!clip.heureApprox,
    miniature: clip.miniature && clip.miniature.length < 60000 ? clip.miniature : null,
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (e2) throw erreur(e2);
  clip.envoye = true; clip.chemin = chemin;
  await clipsLocaux.ecrire(clip);
}

// Nouvelle heure de prise d'un clip déjà en ligne. false si le serveur refuse (pas le droit, ou serveur pas encore à jour).
export async function corrigerHeure(clip) {
  const { data, error } = await sb.from('clips').update({ debut: new Date(clip.debut).toISOString(), heure_approx: !!clip.heureApprox })
    .eq('id', clip.id).select('id');
  if (error && !/permission|denied|policy/i.test(error.message)) throw erreur(error);
  return !error && data.length > 0;
}

// Envoie tout ce qui attend (appelé au démarrage, au retour du réseau, après chaque prise).
let enCours = false;
export async function envoyerEnAttente(surChangement) {
  if (!sb || enCours || !navigator.onLine) return;
  enCours = true;
  try {
    for (const p of await projetsLocaux.tous()) {
      if (!p.distant) continue;
      for (const c of await clipsLocaux.duProjet(p.id)) {
        if (c.envoye && c.heureAEnvoyer) {
          try {
            const ok = await corrigerHeure(c);
            c.heureAEnvoyer = false; c.heureLocale = !ok; // refusé : l'heure reste corrigée sur ce téléphone seulement
            await clipsLocaux.ecrire(c); surChangement?.();
          } catch (e) { console.warn('heure', e); return; }
          continue;
        }
        if (c.envoye || !c.blob || c.echec) continue;
        try { await envoyer(c); surChangement?.(); }
        catch (e) {
          console.warn('envoi', e);
          if (!navigator.onLine || /connexion|fetch|network|timeout|JWT|token/i.test(e.message)) return; // on réessaiera plus tard
          c.echec = e.message; await clipsLocaux.ecrire(c); surChangement?.(); // ce clip-là ne bloque pas les suivants
        }
      }
    }
  } finally { enCours = false; }
  try { await envoyerMontage(); } catch (e) { console.warn('montage', e); }
}

// Récupère la liste des clips du projet (les vidéos des autres arrivent sans le fichier, chargé à la demande).
export async function recevoir(projet, prenom) {
  const projetId = projet.id;
  // Vérifie qu'on est bien membre (session perdue = nouvel utilisateur) : sinon on rejoint avec le code,
  // et sans ça on ne touche à rien, pour ne jamais effacer de clips par erreur.
  const uid = await monId();
  const { data: moi, error: em } = await sb.from('membres').select('user_id').eq('projet_id', projetId).eq('user_id', uid);
  if (em) throw erreur(em);
  if (!moi.length) {
    if (!projet.code) return;
    await rejoindre(projet.code, prenom);
  }
  // Réglages du projet (nom, montage libre) : ils peuvent avoir changé chez le créateur.
  const { data: pr } = await sb.from('projets').select('nom,montage_libre,cree_par').eq('id', projetId).maybeSingle();
  if (pr) {
    const avant = JSON.stringify([projet.nom, projet.montageLibre, projet.createur]);
    projet.nom = pr.nom; projet.montageLibre = !!pr.montage_libre; projet.createur = pr.cree_par;
    if (JSON.stringify([projet.nom, projet.montageLibre, projet.createur]) !== avant) await projetsLocaux.ecrire(projet);
  }
  const { data, error } = await sb.from('clips').select('*').eq('projet_id', projetId).order('debut');
  if (error) throw erreur(error);
  const locaux = new Map((await clipsLocaux.duProjet(projetId)).map(c => [c.id, c]));
  const distants = new Set();
  for (const r of data) {
    distants.add(r.id);
    const l = locaux.get(r.id);
    if (l) {
      let change = false;
      if (!l.miniature && r.miniature) { l.miniature = r.miniature; change = true; }
      // heure corrigée par quelqu'un d'autre (sauf si on a nous-mêmes une correction en attente)
      const d = new Date(r.debut).getTime();
      if (!l.heureAEnvoyer && !l.heureLocale && Math.abs(d - l.debut) > 1) { l.debut = d; l.heureApprox = r.heure_approx; l.sourceHeure = 'manuelle'; change = true; }
      if (change) await clipsLocaux.ecrire(l);
      continue;
    }
    await clipsLocaux.ecrire({
      id: r.id, projetId, debut: new Date(r.debut).getTime(), dureeMs: r.duree_ms, mime: r.mime, taille: r.taille,
      auteur: r.auteur, userId: r.user_id, heureApprox: r.heure_approx, blob: null, envoye: true, chemin: r.chemin,
      miniature: r.miniature || null,
    });
  }
  // Un clip supprimé en ligne disparaît chez les autres. Mais l'auteur garde TOUJOURS sa vidéo d'origine
  // sur son téléphone (marquée « retirée du projet »), pour qu'une fausse manip ne perde jamais un souvenir.
  for (const c of locaux.values()) {
    if (!c.envoye || distants.has(c.id) || c.retire) continue;
    if (c.blob && (!c.userId || c.userId === uid)) { c.retire = true; await clipsLocaux.ecrire(c); }
    else await clipsLocaux.supprimer(c.id);
  }
  try { return await recevoirMontage(projet); } catch (e) { console.warn('montage', e); return false; }
}

// Remet en ligne un clip retiré du projet (il est renvoyé).
export async function remettre(clip) {
  clip.retire = false; clip.envoye = false; clip.echec = null;
  await clipsLocaux.ecrire(clip);
}

export async function reglerMontageLibre(projet, actif) {
  const { data, error } = await sb.from('projets').update({ montage_libre: actif }).eq('id', projet.id).select('montage_libre');
  if (error) throw erreur(error);
  if (!data.length) throw new Error('Seule la personne qui a créé le projet peut changer ce réglage.');
  projet.montageLibre = !!data[0].montage_libre;
  await projetsLocaux.ecrire(projet);
}

export async function telecharger(clip) {
  if (clip.blob) return clip.blob;
  const { data, error } = await sb.storage.from('clips').download(clip.chemin);
  if (error) throw erreur(error);
  clip.blob = new Blob([data], { type: clip.mime.split(';')[0] });
  await clipsLocaux.ecrire(clip);
  return clip.blob;
}

// Vignette fabriquée après coup : partagée seulement si elle manque encore en ligne (règle du serveur).
export async function poserMiniature(clip) {
  if (!actif() || !clip.miniature || clip.miniature.length >= 60000) return false;
  const { data, error } = await sb.rpc('poser_miniature', { clip: clip.id, image: clip.miniature });
  if (error) { console.warn('vignette', error.message); return false; }
  return !!data;
}

export async function supprimer(clip) {
  if (clip.envoye && !clip.retire) {
    const { data, error } = await sb.from('clips').delete().eq('id', clip.id).select('id');
    if (error) throw erreur(error);
    if (!data.length) throw new Error('Tu ne peux supprimer que tes clips (sauf si le créateur active le montage libre).');
    const { data: f, error: ef } = await sb.storage.from('clips').remove([clip.chemin]);
    if (ef || !f?.length) console.warn('fichier non effacé en ligne', clip.chemin, ef);
  }
  await clipsLocaux.supprimer(clip.id);
}

export async function renommer(projetId, nom) {
  // n'aboutit que pour le créateur du projet (règle côté serveur) ; ailleurs le nom change seulement ici
  await sb.from('projets').update({ nom }).eq('id', projetId);
}

export async function quitter(projetId) {
  const id = await monId();
  await sb.from('membres').delete().eq('projet_id', projetId).eq('user_id', id);
}

// ---------- montage partagé ----------
// Chaque réglage du montage est une ligne « clé → valeur » du projet en ligne : tout le monde a le même film,
// et quand deux personnes changent la même chose, la dernière l'emporte. Clés : clip:<id>:<champ>, ordre,
// transitions, mixage, musique (avec « :<id du clip> » pour une vidéo retouchée seule).
const CHAMPS_CLIP = ['coupeDebut', 'coupeFin', 'volume', 'vitesse', 'cadre', 'rotation', 'musiqueIci', 'horsFilm'];
const REGLAGE = /^(ordre|transitions|mixage|musique):([0-9a-f-]{36})(:[0-9a-f-]{36})?$/;
const TYPES = ['ordre', 'transitions', 'mixage', 'musique'];
const etats = new Map();      // projetId -> promesse de { vu: {clé: empreinte}, attente: {clé: jeton}, depuis, initialise }
const distants = new Map();   // projetId -> projet partagé ?
let jeton = Date.now();
let montageAbsent = false;    // le serveur n'a pas encore la table « montage »
let minuterie = null;

// Valeur d'un réglage de clip, null quand c'est le réglage de base (rien à partager).
function valeurClip(c, k) {
  const v = c[k];
  if (v == null || v === false) return null;
  if (k === 'coupeDebut' && !v) return null;
  if (k === 'vitesse' && v === 1) return null;
  if (k === 'rotation' && !(((v % 360) + 360) % 360)) return null;
  return v;
}
const empreinte = (cle, v) => cle.startsWith('musique')
  ? (v ? (v.chemin || `local:${v.nom}:${v.blob?.size}`) : 'null')
  : JSON.stringify(v ?? null);
const cleReglage = (cle, pid) => { const [type, cid] = cle.split(':'); return `${type}:${pid}${cid ? ':' + cid : ''}`; };
const absente = (e) => /montage|relation|does not exist|schema cache|PGRST20/i.test(e?.message || '') && !/fetch|network/i.test(e?.message || '');

function etat(pid) {
  if (!etats.has(pid)) etats.set(pid, reglages.lire('partage:' + pid, null)
    .then(e => ({ vu: {}, attente: {}, depuis: null, initialise: false, ...(e || {}) })));
  return etats.get(pid);
}
const garderEtat = (pid, e) => reglages.ecrire('partage:' + pid, e);
async function estDistant(pid) {
  if (!distants.get(pid)) distants.set(pid, !!(await projetsLocaux.lire(pid))?.distant);
  return distants.get(pid);
}

// Appelé à chaque écriture sur le téléphone : ce qui a changé depuis la dernière synchro part en ligne.
async function noter(type, a, v) {
  try {
    let pid, changes;
    if (type === 'clip') {
      if (!a?.projetId || a.retire) return;
      pid = a.projetId; changes = CHAMPS_CLIP.map(k => [`clip:${a.id}:${k}`, valeurClip(a, k)]);
    } else {
      const m = REGLAGE.exec(a); if (!m) return;
      pid = m[2]; changes = [[m[1] + (m[3] || ''), v]];
    }
    if (!(await estDistant(pid))) return;
    const e = await etat(pid); let n = 0;
    for (const [cle, val] of changes)
      if ((e.vu[cle] ?? 'null') !== empreinte(cle, val)) { e.attente[cle] = ++jeton; n++; }
    if (!n) return;
    await garderEtat(pid, e);
    clearTimeout(minuterie);
    minuterie = setTimeout(() => envoyerMontage().catch(err => console.warn('montage', err)), 1500);
  } catch (err) { console.warn('montage', err); }
}
suivre(noter);

const extAudio = (m) => (m.nom?.match(/\.([a-z0-9]{2,4})$/i)?.[1] || (m.blob?.type || '').split('/')[1] || 'mp3').toLowerCase();

export async function envoyerMontage() {
  if (!sb || montageEnvoi || !navigator.onLine || montageAbsent) return;
  montageEnvoi = true;
  try {
    for (const p of await projetsLocaux.tous()) {
      if (!p.distant) continue;
      const e = await etat(p.id);
      const cles = Object.keys(e.attente); if (!cles.length) continue;
      const clipsP = new Map((await clipsLocaux.duProjet(p.id)).map(c => [c.id, c]));
      const lignes = [], faites = [];
      for (const cle of cles) {
        let val;
        if (cle.startsWith('clip:')) {
          const [, cid, k] = cle.split(':'); const c = clipsP.get(cid);
          if (!c || c.retire) { delete e.attente[cle]; continue; }
          val = valeurClip(c, k);
        } else {
          const rk = cleReglage(cle, p.id);
          val = await reglages.lire(rk, null);
          if (cle.startsWith('musique') && val) {
            if (!val.chemin && val.blob) {
              const chemin = `${p.id}/musique/${uuid()}.${extAudio(val)}`;
              const { error } = await sb.storage.from('clips').upload(chemin, val.blob, { contentType: val.blob.type || 'audio/mpeg', upsert: false });
              if (error) {
                if (/fetch|network|timeout|JWT|token/i.test(error.message)) throw erreur(error);
                console.warn('musique non partagée', error); delete e.attente[cle]; continue; // trop grosse… : elle reste sur ce téléphone
              }
              val = { ...val, chemin, mime: val.blob.type || '' };
              await reglages.ecrire(rk, val);
            }
            val = { nom: val.nom, chemin: val.chemin, mime: val.mime || val.blob?.type || '' };
          }
        }
        lignes.push({ projet_id: p.id, cle, valeur: val });
        faites.push([cle, empreinte(cle, val), e.attente[cle]]);
      }
      if (lignes.length) {
        const { error } = await sb.from('montage').upsert(lignes, { onConflict: 'projet_id,cle' });
        if (error) { if (absente(error)) { montageAbsent = true; return; } throw erreur(error); }
        // une clé rechangée pendant l'envoi garde son attente : elle repartira au prochain tour
        for (const [cle, f, j] of faites) { e.vu[cle] = f; if (e.attente[cle] === j) delete e.attente[cle]; }
      }
      await garderEtat(p.id, e);
    }
  } finally { montageEnvoi = false; }
}
let montageEnvoi = false;

// Récupère le montage des autres. continuer() faux = on n'applique plus rien (l'écran a changé entre-temps).
// Renvoie true si quelque chose a changé sur ce téléphone.
export async function recevoirMontage(projet, continuer = () => true) {
  if (!sb || montageAbsent || !projet?.distant || !navigator.onLine) return false;
  const pid = projet.id, e = await etat(pid);
  let q = sb.from('montage').select('cle,valeur,modifie_le').eq('projet_id', pid).order('modifie_le');
  if (e.depuis) q = q.gte('modifie_le', new Date(new Date(e.depuis).getTime() - 10000).toISOString());
  const { data, error } = await q;
  if (error) { if (absente(error)) { montageAbsent = true; return false; } throw erreur(error); }
  if (!continuer()) return false;
  const clipsP = new Map((await clipsLocaux.duProjet(pid)).map(c => [c.id, c]));
  const touches = new Map(); let change = false;
  for (const r of data) {
    if (!e.depuis || new Date(r.modifie_le) > new Date(e.depuis)) e.depuis = r.modifie_le;
    if (e.attente[r.cle]) continue; // notre changement pas encore parti l'emporte
    const f = empreinte(r.cle, r.valeur);
    if ((e.vu[r.cle] ?? 'null') === f) continue;
    if (r.cle.startsWith('clip:')) {
      const [, cid, k] = r.cle.split(':'); const c = clipsP.get(cid);
      if (!c || !CHAMPS_CLIP.includes(k)) continue;
      e.vu[r.cle] = f;
      if (r.valeur == null) delete c[k]; else c[k] = r.valeur;
      touches.set(cid, c);
    } else {
      const [type] = r.cle.split(':'); if (!TYPES.includes(type)) continue;
      const rk = cleReglage(r.cle, pid);
      let val = r.valeur;
      e.vu[r.cle] = f;
      if (type === 'musique' && val) {
        if ((await reglages.lire(rk, null))?.chemin === val.chemin) continue;
        val = { nom: val.nom, chemin: val.chemin, mime: val.mime || '', blob: null }; // le fichier arrive quand on en a besoin
      }
      await reglages.ecrire(rk, val); change = true;
    }
  }
  for (const c of touches.values()) await clipsLocaux.ecrire(c);
  if (touches.size) change = true;
  // Première synchro en 1.17 : ce qui était déjà réglé sur ce téléphone (et que personne n'a encore partagé) part en ligne.
  if (!e.initialise) {
    for (const c of clipsP.values()) {
      if (c.retire) continue;
      for (const k of CHAMPS_CLIP) {
        const cle = `clip:${c.id}:${k}`;
        if (valeurClip(c, k) !== null && !(cle in e.vu) && !e.attente[cle]) e.attente[cle] = ++jeton;
      }
    }
    for (const suffixe of ['', ...[...clipsP.keys()].map(id => ':' + id)])
      for (const type of TYPES) {
        const cle = type + suffixe;
        if (cle in e.vu || e.attente[cle]) continue;
        const v = await reglages.lire(cleReglage(cle, pid), null);
        if (v != null && !(type === 'musique' && !v.blob && !v.chemin)) e.attente[cle] = ++jeton;
      }
    e.initialise = true;
  }
  await garderEtat(pid, e);
  if (Object.keys(e.attente).length) envoyerMontage().catch(err => console.warn('montage', err));
  return change;
}

// Musique partagée par quelqu'un d'autre : on la télécharge la première fois qu'on en a besoin.
export async function musiquePrete(cle, m) {
  if (!m || m.blob || !m.chemin) return m;
  if (!sb) return null;
  try {
    const { data, error } = await sb.storage.from('clips').download(m.chemin);
    if (error) throw error;
    const v = { ...m, blob: new Blob([data], { type: m.mime || data.type || 'audio/mpeg' }) };
    await reglages.ecrire('musique:' + cle, v);
    return v;
  } catch (e) { console.warn('musique', e); return null; }
}
