// Enregistrer / partager un fichier vidéo, dans le navigateur comme dans l'APK Android.
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export const natif = () => Capacitor.isNativePlatform();

function enBase64(blob) {
  return new Promise((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1]);
    r.onerror = () => ko(r.error);
    r.readAsDataURL(blob);
  });
}

// Écrit par tranches pour ne pas saturer la mémoire avec un gros film.
async function ecrireNatif(blob, nom, dossier) {
  const tranche = 3 * 1024 * 1024; // multiple de 3 : base64 sans remplissage au milieu
  let premier = true;
  for (let i = 0; i < blob.size; i += tranche) {
    const data = await enBase64(blob.slice(i, i + tranche));
    if (premier) await Filesystem.writeFile({ path: nom, data, directory: dossier, recursive: true });
    else await Filesystem.appendFile({ path: nom, data, directory: dossier });
    premier = false;
  }
  return (await Filesystem.getUri({ path: nom, directory: dossier })).uri;
}

/** Propose d'enregistrer ou d'envoyer les fichiers (galerie, Drive, WhatsApp…). */
export async function partager(fichiers, titre = 'Instants') {
  if (natif()) {
    const uris = [];
    for (const f of fichiers) uris.push(await ecrireNatif(f.blob, `partage/${f.nom}`, Directory.Cache));
    window.dispatchEvent(new Event('instants-dialogue')); // le partage cache la page : ce n'est pas une sortie
    await Share.share({ title: titre, files: uris, dialogTitle: 'Enregistrer ou envoyer' });
    return 'partage';
  }
  const objets = fichiers.map(f => new File([f.blob], f.nom, { type: f.blob.type || 'video/mp4' }));
  if (navigator.canShare?.({ files: objets })) {
    window.dispatchEvent(new Event('instants-dialogue'));
    try { await navigator.share({ files: objets, title: titre }); return 'partage'; }
    catch (e) { if (e.name === 'AbortError') return 'annule'; }
  }
  for (const f of objets) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    await new Promise(r => setTimeout(r, 400));
  }
  return 'telecharge';
}

/** Android : copie aussi dans Documents/Instants pour garder une trace. */
export async function garderDansDocuments(blob, nom) {
  if (!natif()) return null;
  try { return await ecrireNatif(blob, `Instants/${nom}`, Directory.Documents); } catch (_) { return null; }
}
