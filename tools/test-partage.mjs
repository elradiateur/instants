// Test du partage avec deux membres (deux sessions anonymes) : node tools/test-partage.mjs
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_CLE } from '../src/config.js';

const memoire = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const client = () => createClient(SUPABASE_URL, SUPABASE_CLE, { auth: { storage: memoire(), persistSession: true } });
const ok = (cond, msg) => { console.log((cond ? '✅ ' : '❌ ') + msg); if (!cond) process.exitCode = 1; };
const verif = ({ error, data }, msg) => { if (error) { console.log('❌ ' + msg + ' : ' + error.message); process.exit(1); } return data; };

const A = client(), B = client(), C = client();
const ua = verif(await A.auth.signInAnonymously(), 'connexion A').user.id;
const ub = verif(await B.auth.signInAnonymously(), 'connexion B').user.id;
verif(await C.auth.signInAnonymously(), 'connexion C');
ok(ua && ub && ua !== ub, 'deux utilisateurs anonymes distincts');

const h = verif(await A.rpc('heure_serveur'), 'heure serveur');
ok(Math.abs(new Date(h) - Date.now()) < 60000, `heure du serveur lue (${h})`);

const p = verif(await A.rpc('creer_projet', { p_nom: 'Test partage', p_prenom: 'Alice' }), 'création projet');
ok(/^[A-Z2-9]{6}$/.test(p.code), `projet créé, code ${p.code}`);

const cRien = await C.from('clips').select('*').eq('projet_id', p.id);
ok(!cRien.error && cRien.data.length === 0, 'un inconnu sans le code ne voit rien');

const mauvais = await B.rpc('rejoindre_projet', { p_code: 'ZZZZZZ', p_prenom: 'Bob' });
ok(mauvais.error && /code inconnu/.test(mauvais.error.message), 'mauvais code refusé');
verif(await B.rpc('rejoindre_projet', { p_code: p.code.toLowerCase(), p_prenom: 'Bob' }), 'B rejoint');
const membres = verif(await A.from('membres').select('prenom').eq('projet_id', p.id), 'membres');
ok(membres.length === 2, `membres : ${membres.map(m => m.prenom).join(', ')}`);

// chacun envoie un clip ; B filme AVANT A
const envoyer = async (sb, nom, debut) => {
  const id = crypto.randomUUID(); const chemin = `${p.id}/${id}.webm`;
  verif(await sb.storage.from('clips').upload(chemin, new Blob([new Uint8Array(1000).fill(7)], { type: 'video/webm' }), { contentType: 'video/webm', upsert: false }), 'envoi fichier ' + nom);
  verif(await sb.from('clips').upsert({ id, projet_id: p.id, auteur: nom, debut: new Date(debut).toISOString(), duree_ms: 2000, chemin, mime: 'video/webm', taille: 1000 }, { onConflict: 'id', ignoreDuplicates: true }), 'fiche clip ' + nom);
  return { id, chemin };
};
const t = Date.now();
const ca = await envoyer(A, 'Alice', t);
const cb = await envoyer(B, 'Bob', t - 5000);
const renvoi = await A.storage.from('clips').upload(ca.chemin, new Blob([new Uint8Array(10)]), { upsert: false });
ok(renvoi.error && /exists|Duplicate/i.test(renvoi.error.message), 'renvoyer le même clip ne crée pas de doublon');

const liste = verif(await A.from('clips').select('auteur,debut').eq('projet_id', p.id).order('debut'), 'liste');
ok(liste.map(c => c.auteur).join(',') === 'Bob,Alice', 'clips triés par heure de début (Bob avant Alice)');

const dl = verif(await A.storage.from('clips').download(cb.chemin), 'A télécharge le clip de B');
ok(dl.size === 1000, 'A récupère la vidéo de B');
const dlC = await C.storage.from('clips').download(cb.chemin);
ok(!!dlC.error, "un inconnu ne peut pas télécharger les vidéos");

// --- montage libre désactivé (par défaut) : chacun ne supprime que ses clips
const supprAutre = await A.from('clips').delete().eq('id', cb.id).select();
ok(!supprAutre.error && supprAutre.data.length === 0, "montage libre éteint : A ne peut pas supprimer le clip de B");
const rmAutre = await A.storage.from('clips').remove([cb.chemin]);
ok(!rmAutre.error && rmAutre.data.length === 0, "montage libre éteint : A ne peut pas effacer la vidéo de B");
ok(!(await A.storage.from('clips').download(cb.chemin)).error, 'la vidéo de B est toujours là');

// --- seul le créateur change le réglage
const parB = await B.from('projets').update({ montage_libre: true }).eq('id', p.id).select();
ok(!parB.error ? parB.data.length === 0 : true, "B (pas créateur) ne peut pas activer le montage libre");
const code = await A.from('projets').update({ code: 'AAAAAA' }).eq('id', p.id).select();
ok(!!code.error, 'personne ne peut changer le code d’invitation');
const active = verif(await A.from('projets').update({ montage_libre: true }).eq('id', p.id).select('montage_libre'), 'A active');
ok(active[0]?.montage_libre === true, 'A (créateur) active le montage libre');
const vuParB = verif(await B.from('projets').select('montage_libre').eq('id', p.id), 'B lit le réglage');
ok(vuParB[0]?.montage_libre === true, 'B voit le réglage activé');

// --- montage libre activé : C (inconnu) toujours refusé, A supprime le clip de B
const parC = await C.from('clips').delete().eq('id', ca.id).select();
ok(!parC.error && parC.data.length === 0, 'un inconnu ne peut toujours rien supprimer');
const rmC = await C.storage.from('clips').remove([ca.chemin]);
ok(!rmC.error && rmC.data.length === 0, 'un inconnu ne peut pas effacer de vidéo');
const ligne = verif(await A.from('clips').delete().eq('id', cb.id).select(), 'A supprime le clip de B');
ok(ligne.length === 1, 'montage libre : A supprime la fiche du clip de B');
const fichier = verif(await A.storage.from('clips').remove([cb.chemin]), 'A efface la vidéo de B');
ok(fichier.length === 1, 'montage libre : A efface vraiment la vidéo de B');
ok(!!(await B.storage.from('clips').download(cb.chemin)).error, 'la vidéo de B n’existe plus en ligne');
const apres = verif(await A.from('clips').select('id').eq('projet_id', p.id), 'liste après suppression');
ok(apres.length === 1, 'le clip supprimé disparaît pour tout le monde');

verif(await B.from('membres').delete().eq('projet_id', p.id).eq('user_id', ub), 'B quitte');
const bApres = await B.from('clips').select('id').eq('projet_id', p.id);
ok(!bApres.error && bApres.data.length === 0, 'après avoir quitté, B ne voit plus le projet');

// ménage
await A.storage.from('clips').remove([ca.chemin]);
await A.from('clips').delete().eq('id', ca.id);
console.log('fin du test (projet de test laissé vide :', p.code + ')');
process.exit(process.exitCode ?? 0);
