// Stockage local sur le téléphone (IndexedDB) : rien n'est perdu sans réseau.
// projets : { id, nom, code|null, distant:boolean, creeLe }
// clips   : { id, projetId, debut(ms UTC), dureeMs, mime, taille, auteur, userId,
//             heureApprox, blob|null, envoye:boolean, chemin|null }

const NOM = 'instants';
let db;

function ouvrir() {
  if (db) return Promise.resolve(db);
  return new Promise((ok, ko) => {
    const r = indexedDB.open(NOM, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('projets', { keyPath: 'id' });
      const c = d.createObjectStore('clips', { keyPath: 'id' });
      c.createIndex('projet', 'projetId');
      d.createObjectStore('reglages');
    };
    r.onsuccess = () => { db = r.result; ok(db); };
    r.onerror = () => ko(r.error);
  });
}

function req(r) { return new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); }); }
async function magasin(nom, mode = 'readonly') { return (await ouvrir()).transaction(nom, mode).objectStore(nom); }

export const projets = {
  tous: async () => (await req((await magasin('projets')).getAll())).sort((a, b) => b.creeLe - a.creeLe),
  lire: async (id) => req((await magasin('projets')).get(id)),
  ecrire: async (p) => req((await magasin('projets', 'readwrite')).put(p)),
  supprimer: async (id) => {
    for (const c of await clips.duProjet(id)) await clips.supprimer(c.id);
    return req((await magasin('projets', 'readwrite')).delete(id));
  },
};

export const clips = {
  duProjet: async (projetId) =>
    (await req((await magasin('clips')).index('projet').getAll(projetId))).sort((a, b) => a.debut - b.debut),
  lire: async (id) => req((await magasin('clips')).get(id)),
  ecrire: async (c) => req((await magasin('clips', 'readwrite')).put(c)),
  supprimer: async (id) => req((await magasin('clips', 'readwrite')).delete(id)),
};

export const reglages = {
  lire: async (cle, defaut = null) => { const v = await req((await magasin('reglages')).get(cle)); return v ?? defaut; },
  ecrire: async (cle, v) => req((await magasin('reglages', 'readwrite')).put(v, cle)),
};

// Demande au navigateur de ne pas effacer les vidéos quand la place manque.
export async function stockagePersistant() {
  try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch (_) {}
  return false;
}

export function uuid() {
  return crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
}
