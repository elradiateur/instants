// Partage en ligne (Supabase) : projets communs, envoi et réception des clips.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_CLE } from './config.js';
import { reglages, clips as clipsLocaux, projets as projetsLocaux } from './stockage.js';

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
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (e2) throw erreur(e2);
  clip.envoye = true; clip.chemin = chemin;
  await clipsLocaux.ecrire(clip);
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
  const { data, error } = await sb.from('clips').select('*').eq('projet_id', projetId).order('debut');
  if (error) throw erreur(error);
  const locaux = new Map((await clipsLocaux.duProjet(projetId)).map(c => [c.id, c]));
  const distants = new Set();
  for (const r of data) {
    distants.add(r.id);
    if (locaux.has(r.id)) continue;
    await clipsLocaux.ecrire({
      id: r.id, projetId, debut: new Date(r.debut).getTime(), dureeMs: r.duree_ms, mime: r.mime, taille: r.taille,
      auteur: r.auteur, userId: r.user_id, heureApprox: r.heure_approx, blob: null, envoye: true, chemin: r.chemin,
    });
  }
  // Un clip supprimé par son auteur disparaît aussi chez les autres.
  for (const c of locaux.values()) if (c.envoye && !distants.has(c.id)) await clipsLocaux.supprimer(c.id);
}

export async function telecharger(clip) {
  if (clip.blob) return clip.blob;
  const { data, error } = await sb.storage.from('clips').download(clip.chemin);
  if (error) throw erreur(error);
  clip.blob = new Blob([data], { type: clip.mime.split(';')[0] });
  await clipsLocaux.ecrire(clip);
  return clip.blob;
}

export async function supprimer(clip) {
  if (clip.envoye) {
    const { error } = await sb.from('clips').delete().eq('id', clip.id);
    if (error) throw erreur(error);
    await sb.storage.from('clips').remove([clip.chemin]);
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
