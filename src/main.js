import './style.css';
import * as local from './stockage.js';
import * as nuage from './nuage.js';
import { Camera, dureeFichier } from './camera.js';
import { partager, garderDansDocuments } from './fichiers.js';

const app = document.getElementById('app');
const COULEURS = ['#ff6b4a', '#3fb6ff', '#ffc531', '#7ce07a', '#c38bff', '#ff7fb5', '#4fe0d0', '#ff9f43'];
let prenom = '';
let camera = null;
let rafraichir = null; // re-dessine l'écran courant
let sonde = null;      // minuterie de l'écran projet

// ---------- outils ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, el = app) => el.querySelector(sel);
const dureeTxt = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`; };
const tailleTxt = (o) => o > 1e9 ? `${(o / 1e9).toFixed(2)} Go` : o > 1e6 ? `${(o / 1e6).toFixed(1)} Mo` : `${Math.round(o / 1e3)} ko`;
const heureTxt = (ms) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const jourTxt = (ms) => new Date(ms).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
function couleur(nom) { let h = 0; for (const c of String(nom)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COULEURS[h % COULEURS.length]; }

function toast(texte, duree = 3000) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = texte;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('vu'), 10);
  setTimeout(() => { t.classList.remove('vu'); setTimeout(() => t.remove(), 300); }, duree);
}

function boite(html, init) {
  const fond = document.createElement('div');
  fond.className = 'fond';
  fond.innerHTML = `<div class="boite">${html}</div>`;
  document.body.appendChild(fond);
  const fermer = () => fond.remove();
  fond.addEventListener('click', (e) => { if (e.target === fond) fermer(); });
  init?.(fond, fermer);
  return fermer;
}

function demander(titre, { placeholder = '', valeur = '', bouton = 'Valider', aide = '', majuscules = false } = {}) {
  return new Promise((ok) => {
    boite(`<h2>${esc(titre)}</h2>${aide ? `<p class="aide">${aide}</p>` : ''}
      <input class="champ" ${majuscules ? 'style="text-transform:uppercase;letter-spacing:.2em"' : ''}
        placeholder="${esc(placeholder)}" value="${esc(valeur)}" maxlength="80">
      <div class="rangee"><button class="bouton discret" data-a="non">Annuler</button>
      <button class="bouton" data-a="oui">${esc(bouton)}</button></div>`, (f, fermer) => {
      const champ = $('input', f);
      setTimeout(() => champ.focus(), 50);
      const fin = (v) => { fermer(); ok(v); };
      $('[data-a=non]', f).onclick = () => fin(null);
      $('[data-a=oui]', f).onclick = () => fin(champ.value.trim() || null);
      champ.onkeydown = (e) => { if (e.key === 'Enter') fin(champ.value.trim() || null); };
    });
  });
}

function confirmer(texte, bouton = 'Supprimer') {
  return new Promise((ok) => {
    boite(`<p>${texte}</p><div class="rangee"><button class="bouton discret" data-a="non">Annuler</button>
      <button class="bouton danger" data-a="oui">${esc(bouton)}</button></div>`, (f, fermer) => {
      $('[data-a=non]', f).onclick = () => { fermer(); ok(false); };
      $('[data-a=oui]', f).onclick = () => { fermer(); ok(true); };
    });
  });
}

// Petite image du clip (première seconde), gardée avec le clip.
function miniature(blob) {
  return new Promise((ok) => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    const url = URL.createObjectURL(blob);
    const fin = (r) => { URL.revokeObjectURL(url); ok(r); };
    v.onloadeddata = () => { v.currentTime = Math.min(0.3, (v.duration || 1) / 2); };
    v.onseeked = () => {
      try {
        const c = document.createElement('canvas');
        const r = v.videoWidth / v.videoHeight || 1;
        c.height = 160; c.width = Math.round(160 * r);
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        fin(c.toDataURL('image/jpeg', 0.7));
      } catch (_) { fin(null); }
    };
    v.onerror = () => fin(null);
    setTimeout(() => fin(null), 6000);
    v.src = url;
  });
}

// ---------- navigation (#/…, le bouton retour d'Android marche tout seul) ----------
function aller(route, remplacer = false) {
  if (remplacer) history.replaceState(null, '', '#' + route); else location.hash = route;
  if (remplacer) router();
}
window.addEventListener('hashchange', router);

async function router() {
  clearInterval(sonde); sonde = null; rafraichir = null;
  if (camera && !location.hash.endsWith('/camera')) { camera.fermer(); camera = null; }
  document.body.classList.remove('plein');
  const r = location.hash.replace(/^#/, '') || '/';
  if (!prenom) return ecranBienvenue();
  let m;
  if ((m = r.match(/^\/p\/([\w-]+)\/camera$/))) return ecranCamera(m[1]);
  if ((m = r.match(/^\/p\/([\w-]+)\/film$/))) return ecranLecture(m[1]);
  if ((m = r.match(/^\/p\/([\w-]+)$/))) return ecranProjet(m[1]);
  if (r === '/reglages') return ecranReglages();
  return ecranAccueil();
}

// ---------- écrans ----------
function ecranBienvenue() {
  app.innerHTML = `<main class="centre">
    <div class="logo">Instants</div>
    <p class="accroche">Filmez à plusieurs, chacun avec son téléphone.<br>Les clips se rangent tout seuls dans l'ordre où ils ont été pris.</p>
    <input class="champ" id="prenom" placeholder="Ton prénom" maxlength="40" autocomplete="given-name">
    <button class="bouton large" id="go">C'est parti</button></main>`;
  const go = async () => {
    const v = $('#prenom').value.trim();
    if (!v) return $('#prenom').focus();
    prenom = v; await local.reglages.ecrire('prenom', v);
    local.stockagePersistant();
    router();
  };
  $('#go').onclick = go;
  $('#prenom').onkeydown = (e) => { if (e.key === 'Enter') go(); };
}

async function ecranAccueil() {
  const liste = await local.projets.tous();
  const infos = await Promise.all(liste.map(async p => {
    const c = await local.clips.duProjet(p.id);
    return { p, n: c.length, duree: c.reduce((s, x) => s + x.dureeMs, 0), image: c.find(x => x.miniature)?.miniature };
  }));
  app.innerHTML = `<header class="barre"><div class="logo petit">Instants</div>
      <button class="icone" id="reglages" aria-label="Réglages">⚙</button></header>
    <main>
      ${!nuage.actif() ? `<div class="bandeau">Mode hors ligne : les projets restent sur ce téléphone.
        <a href="#/reglages">Activer le partage</a></div>` : ''}
      <div class="actions">
        <button class="bouton" id="nouveau">＋ Nouveau projet</button>
        <button class="bouton secondaire" id="rejoindre" ${nuage.actif() ? '' : 'disabled'}>Rejoindre avec un code</button>
      </div>
      ${infos.length ? `<div class="grille">${infos.map(({ p, n, duree, image }) => `
        <a class="carte" href="#/p/${p.id}">
          <div class="vignette" style="${image ? `background-image:url(${image})` : ''}">${image ? '' : '🎬'}</div>
          <div class="carte-texte"><b>${esc(p.nom)}</b>
          <span>${n} clip${n > 1 ? 's' : ''} · ${dureeTxt(duree)}${p.distant ? ' · partagé' : ''}</span></div></a>`).join('')}</div>`
        : `<p class="vide">Aucun projet pour l'instant.<br>Crée-en un (anniversaire, vacances, mariage…) puis invite la famille avec son code.</p>`}
    </main>`;
  $('#reglages').onclick = () => aller('/reglages');
  $('#nouveau').onclick = async () => {
    const nom = await demander('Nouveau projet', { placeholder: 'Ex. : Noël chez Mamie', bouton: 'Créer' });
    if (!nom) return;
    try {
      let p;
      if (nuage.actif()) {
        const d = await nuage.creerProjet(nom, prenom);
        p = { id: d.id, nom: d.nom, code: d.code, distant: true, creeLe: Date.now() };
      } else p = { id: local.uuid(), nom, code: null, distant: false, creeLe: Date.now() };
      await local.projets.ecrire(p);
      aller('/p/' + p.id);
    } catch (e) { toast(e.message); }
  };
  $('#rejoindre').onclick = async () => {
    const code = await demander('Rejoindre un projet', { placeholder: 'CODE', bouton: 'Rejoindre', majuscules: true,
      aide: 'Demande le code à 6 lettres à la personne qui a créé le projet.' });
    if (!code) return;
    try {
      const d = await nuage.rejoindre(code, prenom);
      if (!(await local.projets.lire(d.id))) await local.projets.ecrire({ id: d.id, nom: d.nom, code: d.code, distant: true, creeLe: Date.now() });
      aller('/p/' + d.id);
    } catch (e) { toast(e.message); }
  };
}

async function ecranProjet(id) {
  const p = await local.projets.lire(id);
  if (!p) return aller('/', true);
  let monUid = await nuage.monId();
  let gens = [];

  const dessiner = async () => {
    const liste = await local.clips.duProjet(id);
    const total = liste.reduce((s, c) => s + c.dureeMs, 0);
    const taille = liste.reduce((s, c) => s + (c.taille || 0), 0);
    const attente = p.distant ? liste.filter(c => !c.envoye).length : 0;
    let jour = '';
    const lignes = liste.map(c => {
      const j = jourTxt(c.debut);
      const entete = j !== jour ? `<h3 class="jour">${esc(j)}</h3>` : '';
      jour = j;
      const moi = !c.userId || c.userId === monUid;
      const etat = !p.distant ? '' : c.echec ? `<span class="etat echec" title="${esc(c.echec)}">non envoyé</span>`
        : !c.envoye ? '<span class="etat attente">envoi…</span>'
        : !c.blob ? '<span class="etat nuage">en ligne</span>' : '';
      return `${entete}<div class="clip" data-id="${c.id}">
        <div class="mini" style="${c.miniature ? `background-image:url(${c.miniature})` : ''};border-color:${couleur(c.auteur)}">${c.miniature ? '' : '▶'}</div>
        <div class="clip-texte"><b style="color:${couleur(c.auteur)}">${esc(c.auteur)}</b>
          <span>${heureTxt(c.debut)}${c.heureApprox ? ' ≈' : ''} · ${dureeTxt(c.dureeMs)}</span></div>
        ${etat}${moi ? `<button class="icone suppr" data-suppr="${c.id}" aria-label="Supprimer">🗑</button>` : ''}</div>`;
    }).join('');
    app.innerHTML = `<header class="barre"><a class="icone" href="#/" aria-label="Retour">‹</a>
        <div class="titre">${esc(p.nom)}</div><button class="icone" id="menu" aria-label="Options">⋯</button></header>
      <main class="projet">
        ${p.distant ? `<button class="code" id="code"><span>Code d'invitation</span><b>${esc(p.code)}</b><span>toucher pour envoyer</span></button>
          <p class="gens">${gens.map(g => `<span style="color:${couleur(g.prenom)}">● ${esc(g.prenom)}</span>`).join(' ')}</p>` : ''}
        <div class="resume">${liste.length} clip${liste.length > 1 ? 's' : ''} · ${dureeTxt(total)} · ${tailleTxt(taille)}
          ${attente ? ` · <b>${attente} en attente d'envoi</b>` : ''}</div>
        <div class="actions">
          <button class="bouton" id="filmer">● Filmer</button>
          <label class="bouton secondaire">Importer<input type="file" accept="video/*" multiple id="importer" hidden></label>
        </div>
        ${liste.length ? `<div class="actions">
          <button class="bouton secondaire" id="voir">▶ Regarder</button>
          <button class="bouton secondaire" id="monter">🎞 Créer le film</button></div>` : ''}
        <div class="frise">${lignes || '<p class="vide">Pas encore de clip. Appuie sur Filmer et maintiens le bouton rond pour enregistrer.</p>'}</div>
      </main>`;
    $('#filmer').onclick = () => aller(`/p/${id}/camera`);
    $('#voir') && ($('#voir').onclick = () => aller(`/p/${id}/film`));
    $('#monter') && ($('#monter').onclick = () => creerFilm(p));
    $('#importer').onchange = (e) => importer(p, [...e.target.files]);
    $('#menu').onclick = () => menuProjet(p);
    $('#code') && ($('#code').onclick = async () => {
      const texte = `Rejoins « ${p.nom} » sur Instants pour ajouter tes vidéos ! Code : ${p.code}`;
      try { if (navigator.share) await navigator.share({ text: texte }); else { await navigator.clipboard.writeText(p.code); toast('Code copié'); } }
      catch (_) {}
    });
    app.querySelectorAll('.clip').forEach(el => el.onclick = (e) => {
      if (e.target.closest('[data-suppr]')) return;
      voirClip(liste.find(c => c.id === el.dataset.id));
    });
    app.querySelectorAll('[data-suppr]').forEach(b => b.onclick = async () => {
      const c = liste.find(x => x.id === b.dataset.suppr);
      if (!(await confirmer(p.distant ? 'Supprimer ce clip pour tout le monde ?' : 'Supprimer ce clip ?'))) return;
      try { await (p.distant ? nuage.supprimer(c) : local.clips.supprimer(c.id)); dessiner(); } catch (e) { toast(e.message); }
    });
  };

  const synchro = async () => {
    if (!p.distant || !nuage.actif() || !navigator.onLine) return;
    try {
      await nuage.envoyerEnAttente(() => rafraichir?.());
      await nuage.recevoir(p, prenom);
      gens = await nuage.membres(id);
      monUid = await nuage.monId();
      if (rafraichir === dessiner) dessiner();
    } catch (e) { console.warn(e); }
  };
  rafraichir = dessiner;
  await dessiner();
  synchro();
  sonde = setInterval(synchro, 20000);
}

async function ajouterClip(p, { blob, mime, debut, dureeMs, heureApprox = false }) {
  const c = {
    id: local.uuid(), projetId: p.id, debut, dureeMs, mime, taille: blob.size, auteur: prenom,
    userId: await nuage.monId(), heureApprox, blob, envoye: false, chemin: null, miniature: null,
  };
  await local.clips.ecrire(c);
  miniature(blob).then(async (m) => { if (m) { c.miniature = m; await local.clips.ecrire(c); rafraichir?.(); } });
  if (p.distant) nuage.envoyerEnAttente(() => rafraichir?.());
  return c;
}

async function importer(p, fichiers) {
  let n = 0;
  for (const f of fichiers) {
    if (f.size > 50 * 1024 * 1024 && p.distant) { toast(`« ${f.name} » dépasse 50 Mo : raccourcis-le avant de l'importer.`, 5000); continue; }
    const dureeMs = await dureeFichier(f);
    if (!dureeMs) { toast(`« ${f.name} » n'est pas une vidéo lisible ici.`); continue; }
    // L'heure du fichier est en général celle de la fin de la prise.
    const debut = (f.lastModified || Date.now()) - dureeMs;
    await ajouterClip(p, { blob: f, mime: f.type || 'video/mp4', debut, dureeMs, heureApprox: true });
    n++;
  }
  if (n) toast(`${n} vidéo${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''} (heure approximative ≈)`);
  rafraichir?.();
}

function menuProjet(p) {
  boite(`<h2>${esc(p.nom)}</h2>
    <button class="bouton large secondaire" data-a="sauver">💾 Sauvegarder tous les clips</button>
    <button class="bouton large secondaire" data-a="renommer">✏️ Renommer</button>
    <button class="bouton large danger" data-a="suppr">${p.distant ? 'Quitter le projet' : 'Supprimer le projet'}</button>
    <button class="bouton large discret" data-a="fermer">Fermer</button>`, (f, fermer) => {
    $('[data-a=fermer]', f).onclick = fermer;
    $('[data-a=renommer]', f).onclick = async () => {
      fermer();
      const nom = await demander('Renommer', { valeur: p.nom, bouton: 'Renommer' });
      if (!nom) return;
      p.nom = nom; await local.projets.ecrire(p); rafraichir?.();
      if (p.distant && nuage.actif()) nuage.renommer(p.id, nom).catch(() => {});
    };
    $('[data-a=sauver]', f).onclick = async () => {
      fermer();
      try {
        const liste = await toutTelecharger(p.id);
        await partager(liste.map((c, i) => ({ blob: c.blob, nom: `${String(i + 1).padStart(3, '0')}_${c.auteur}_${new Date(c.debut).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${/mp4/.test(c.mime) ? 'mp4' : 'webm'}` })), p.nom);
      } catch (e) { toast(e.message); }
    };
    $('[data-a=suppr]', f).onclick = async () => {
      fermer();
      const texte = p.distant
        ? 'Quitter ce projet ? Tes clips déjà envoyés restent pour les autres. Tu pourras revenir avec le code.'
        : 'Supprimer ce projet et tous ses clips de ce téléphone ? Impossible de revenir en arrière.';
      if (!(await confirmer(texte, p.distant ? 'Quitter' : 'Supprimer'))) return;
      try { if (p.distant) await nuage.quitter(p.id); } catch (_) {}
      await local.projets.supprimer(p.id);
      aller('/', true);
    };
  });
}

// Télécharge les vidéos des autres (affiche la progression).
async function toutTelecharger(projetId, surProgres) {
  const liste = await local.clips.duProjet(projetId);
  const manque = liste.filter(c => !c.blob);
  let fait = 0;
  for (const c of manque) {
    surProgres?.(fait / manque.length, `Récupération des vidéos ${fait + 1} / ${manque.length}`);
    await nuage.telecharger(c);
    if (!c.miniature) miniature(c.blob).then(m => { if (m) { c.miniature = m; local.clips.ecrire(c); } });
    fait++;
  }
  return liste;
}

function voirClip(c) {
  boite(`<video class="apercu" controls autoplay playsinline></video>
    <p class="aide">${esc(c.auteur)} · ${jourTxt(c.debut)} à ${heureTxt(c.debut)}${c.heureApprox ? ' (heure approximative)' : ''}</p>
    <button class="bouton large discret" data-a="fermer">Fermer</button>`, async (f, fermer) => {
    $('[data-a=fermer]', f).onclick = fermer;
    try {
      const blob = c.blob || await nuage.telecharger(c);
      $('video', f).src = URL.createObjectURL(blob);
    } catch (e) { toast(e.message); fermer(); }
  });
}

async function ecranCamera(id) {
  const p = await local.projets.lire(id);
  if (!p) return aller('/', true);
  document.body.classList.add('plein');
  app.innerHTML = `<div class="camera">
    <video id="vue" playsinline muted autoplay></video>
    <div class="haut"><a class="icone clair" href="#/p/${id}" aria-label="Terminer">✕</a>
      <span class="compteur" id="compteur">0 clip</span>
      <button class="icone clair" id="tourner" aria-label="Changer de caméra">⟲</button></div>
    <div class="bas"><div class="chrono" id="chrono"></div>
      <button class="declencheur" id="rec" aria-label="Maintenir pour filmer"><span></span></button>
      <p class="consigne" id="consigne">Maintiens pour filmer</p></div>
    <div class="erreur" id="erreur" hidden></div></div>`;
  camera = new Camera($('#vue'));
  let n = 0, minuterie = null, bloque = false;
  try { await camera.ouvrir('environment'); }
  catch (e) { const er = $('#erreur'); er.hidden = false; er.innerHTML = `${esc(e.message)}<br><a class="bouton" href="#/p/${id}">Retour</a>`; return; }

  const rec = $('#rec');
  const debut = (e) => {
    e.preventDefault();
    if (bloque || camera.rec) return;
    camera.demarrer(nuage.maintenant);
    rec.classList.add('actif'); navigator.vibrate?.(15);
    $('#consigne').textContent = 'Relâche pour couper';
    minuterie = setInterval(() => {
      const d = camera.duree;
      $('#chrono').textContent = dureeTxt(d);
      if (d > 60000) fin(); // un clip = 1 min max (limite de 50 Mo par vidéo en ligne)
    }, 200);
  };
  const fin = async () => {
    if (!camera?.rec) return;
    clearInterval(minuterie); bloque = true;
    rec.classList.remove('actif');
    $('#consigne').textContent = 'Maintiens pour filmer';
    $('#chrono').textContent = '';
    const r = await camera.arreter();
    bloque = false;
    if (!r) return;
    await ajouterClip(p, r);
    n++; $('#compteur').textContent = `${n} clip${n > 1 ? 's' : ''}`;
  };
  rec.addEventListener('pointerdown', (e) => { rec.setPointerCapture?.(e.pointerId); debut(e); });
  rec.addEventListener('pointerup', fin);
  rec.addEventListener('pointercancel', fin);
  rec.addEventListener('contextmenu', (e) => e.preventDefault());
  $('#tourner').onclick = async () => { if (!camera.rec) try { await camera.retourner(); } catch (e) { toast(e.message); } };
}

async function ecranLecture(id) {
  const p = await local.projets.lire(id);
  if (!p) return aller('/', true);
  document.body.classList.add('plein');
  app.innerHTML = `<div class="lecteur"><video id="lv" playsinline autoplay></video>
    <div class="haut"><a class="icone clair" href="#/p/${id}" aria-label="Fermer">✕</a><span class="compteur" id="info"></span><span></span></div>
    <div class="progres-lecture" id="barres"></div><div class="attente" id="att">Préparation…</div></div>`;
  let liste;
  try { liste = await toutTelecharger(id, (_, t) => { $('#att') && ($('#att').textContent = t); }); }
  catch (e) { $('#att').textContent = e.message; return; }
  $('#att').remove();
  if (!liste.length) return aller('/p/' + id, true);
  $('#barres').innerHTML = liste.map(() => '<i><b></b></i>').join('');
  const v = $('#lv');
  const urls = liste.map(c => URL.createObjectURL(c.blob));
  let i = 0;
  const jouer = (k) => {
    i = k;
    if (i >= liste.length) { urls.forEach(URL.revokeObjectURL); return aller('/p/' + id, true); }
    const c = liste[i];
    $('#info').innerHTML = `<b style="color:${couleur(c.auteur)}">${esc(c.auteur)}</b> · ${heureTxt(c.debut)}`;
    app.querySelectorAll('#barres b').forEach((b, j) => b.style.width = j < i ? '100%' : '0');
    v.src = urls[i];
    v.play().catch(() => {});
  };
  v.onended = () => jouer(i + 1);
  v.onerror = () => jouer(i + 1);
  v.ontimeupdate = () => { const b = app.querySelectorAll('#barres b')[i]; if (b && v.duration) b.style.width = `${v.currentTime / v.duration * 100}%`; };
  v.onclick = (e) => { if (e.clientX < innerWidth / 3) jouer(Math.max(0, i - 1)); else jouer(i + 1); };
  jouer(0);
}

async function creerFilm(p) {
  let fermer;
  const choix = await new Promise((ok) => {
    fermer = boite(`<h2>Créer le film</h2>
      <p class="aide">Tous les clips, dans l'ordre où ils ont été pris, collés en une seule vidéo.</p>
      <div class="choix"><label><input type="radio" name="f" value="vertical" checked> Vertical (téléphone)</label>
      <label><input type="radio" name="f" value="horizontal"> Horizontal (télé)</label></div>
      <div class="choix"><label><input type="radio" name="q" value="normale" checked> Qualité HD</label>
      <label><input type="radio" name="q" value="rapide"> Plus rapide</label></div>
      <div class="rangee"><button class="bouton discret" data-a="non">Annuler</button><button class="bouton" data-a="oui">Créer</button></div>`, (f, fe) => {
      $('[data-a=non]', f).onclick = () => { fe(); ok(null); };
      $('[data-a=oui]', f).onclick = () => ok({ format: $('[name=f]:checked', f).value, qualite: $('[name=q]:checked', f).value });
    });
  });
  if (!choix) return;
  fermer();
  let barre, texte;
  const fermerProgres = boite(`<h2>Montage en cours</h2><div class="jauge"><b></b></div><p class="aide" id="etape">…</p>
    <p class="aide">Garde l'appli ouverte, ça peut prendre quelques minutes.</p>`, (f) => { barre = $('.jauge b', f); texte = $('#etape', f); });
  const progres = (x, t) => { barre.style.width = `${Math.round(x * 100)}%`; texte.textContent = `${t} — ${Math.round(x * 100)} %`; };
  try {
    const liste = await toutTelecharger(p.id, (x, t) => progres(x * 0.1, t));
    const { monter } = await import('./montage.js');
    const film = await monter(liste, { ...choix, progres: (x, t) => progres(0.1 + x * 0.9, t) });
    fermerProgres();
    const nom = `${p.nom.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'film'}.mp4`;
    garderDansDocuments(film, nom);
    boite(`<h2>Le film est prêt 🎉</h2><video class="apercu" controls playsinline src="${URL.createObjectURL(film)}"></video>
      <p class="aide">${tailleTxt(film.size)}</p>
      <button class="bouton large" data-a="partager">Enregistrer / envoyer</button>
      <button class="bouton large discret" data-a="fermer">Fermer</button>`, (f, fe) => {
      $('[data-a=fermer]', f).onclick = fe;
      $('[data-a=partager]', f).onclick = () => partager([{ blob: film, nom }], p.nom).catch(e => toast(e.message));
    });
  } catch (e) { fermerProgres(); toast('Montage impossible : ' + e.message, 6000); console.error(e); }
}

async function ecranReglages() {
  const conf = await nuage.configuration();
  app.innerHTML = `<header class="barre"><a class="icone" href="#/" aria-label="Retour">‹</a><div class="titre">Réglages</div><span></span></header>
    <main>
      <label class="etiquette">Ton prénom (affiché sur tes clips)</label>
      <input class="champ" id="prenom" value="${esc(prenom)}" maxlength="40">
      <h3>Partage en ligne</h3>
      <p class="aide">État : <b>${nuage.actif() ? 'connecté ✅' : 'désactivé'}</b></p>
      ${conf.integree ? '<p class="aide">Le serveur de partage est déjà intégré à l\'appli.</p>' : `
      <label class="etiquette">Adresse Supabase (Project URL)</label>
      <input class="champ" id="url" value="${esc(conf.url)}" placeholder="https://xxxx.supabase.co">
      <label class="etiquette">Clé publique (anon / publishable)</label>
      <input class="champ" id="cle" value="${esc(conf.cle)}" placeholder="eyJ… ou sb_publishable_…">`}
      <button class="bouton large" id="enregistrer">Enregistrer</button>
      <p class="aide petit">Les vidéos restent aussi sur ce téléphone. Pense à « Sauvegarder tous les clips » de temps en temps : l'offre gratuite en ligne est limitée à 1 Go.</p>
    </main>`;
  $('#enregistrer').onclick = async () => {
    const v = $('#prenom').value.trim();
    if (v) { prenom = v; await local.reglages.ecrire('prenom', v); }
    if (!conf.integree) {
      await local.reglages.ecrire('supabaseUrl', $('#url').value.trim());
      await local.reglages.ecrire('supabaseCle', $('#cle').value.trim());
      try { const ok = await nuage.demarrer(); toast(ok ? 'Partage activé' : 'Partage désactivé'); }
      catch (e) { toast(e.message, 5000); }
    } else toast('Enregistré');
    aller('/');
  };
}

// ---------- démarrage ----------
(async () => {
  prenom = await local.reglages.lire('prenom', '');
  await nuage.chargerEcart();
  try { await nuage.demarrer(); } catch (e) { console.warn(e); }
  window.addEventListener('online', () => { nuage.synchroniserHorloge(); nuage.envoyerEnAttente(() => rafraichir?.()); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) nuage.envoyerEnAttente(() => rafraichir?.()); });
  nuage.envoyerEnAttente();
  router();
})();
