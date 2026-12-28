import '@fontsource-variable/nunito';
import './style.css';
import * as local from './stockage.js';
import * as nuage from './nuage.js';
import { Camera, dureeFichier } from './camera.js';
import { partager, garderDansDocuments, natif as estNatif } from './fichiers.js';
import { I } from './icones.js';
import { heureDePrise } from './metadonnees.js';
import { Capacitor, registerPlugin } from '@capacitor/core';
const MiseAJour = registerPlugin('MiseAJour');

const app = document.getElementById('app');
const COULEURS = ['#f4b6a6', '#a9c8f0', '#f5d48f', '#b5dfc4', '#cdb9f0', '#f3b8d3', '#9fe0d6', '#f7c59a'];
let prenom = '';
let camera = null;
let rafraichir = null; // re-dessine l'écran courant
let sonde = null;      // minuterie de l'écran projet
let nettoyer = null;   // arrête l'écran courant (lecture, sons…) quand on le quitte
let veille = null;     // ce que l'écran doit finir avant qu'on mette l'appli en pause (ex. garder le clip en cours)
let exportEnCours = false;

// ---------- outils ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, el = app) => el.querySelector(sel);
const $$ = (sel, el = app) => [...el.querySelectorAll(sel)];
const dureeTxt = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`; };
const dixiemes = (ms) => `${(Math.max(0, ms) / 1000).toFixed(1).replace('.', ',')} s`;
const dureeCourte = (ms) => { const s = Math.max(1, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const tailleTxt = (o) => o > 1e9 ? `${(o / 1e9).toFixed(2)} Go` : o > 1e6 ? `${(o / 1e6).toFixed(1)} Mo` : `${Math.round(o / 1e3)} ko`;
const heureTxt = (ms) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const heureSec = (ms) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const jourTxt = (ms) => new Date(ms).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const jourLong = (ms) => new Date(ms).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
function couleur(nom) { let h = 0; for (const c of String(nom)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COULEURS[h % COULEURS.length]; }
const initiale = (nom) => esc(String(nom || '?').trim().charAt(0).toUpperCase() || '?');
const avatar = (nom, classe = '') => `<span class="avatar ${classe}" style="--c:${couleur(nom)}" title="${esc(nom)}">${initiale(nom)}</span>`;
const pileAvatars = (noms, max = 5) => `<span class="pile">${noms.slice(0, max).map(n => avatar(n)).join('')}${noms.length > max ? `<span class="avatar plus">+${noms.length - max}</span>` : ''}</span>`;

function toast(texte, duree = 3000) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = texte;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add('vu'));
  setTimeout(() => { t.classList.remove('vu'); setTimeout(() => t.remove(), 300); }, duree);
}

function boite(html, init, classe = '') {
  const fond = document.createElement('div');
  fond.className = 'fond';
  fond.innerHTML = `<div class="boite ${classe}"><div class="poignee"></div>${classe === 'fiche' ? `<button class="icone petit fermer-fiche" aria-label="Fermer">${I.fermer}</button>` : ''}${html}</div>`;
  document.body.appendChild(fond);
  requestAnimationFrame(() => fond.classList.add('ouvert'));
  const fermer = () => {
    fond.querySelectorAll('video, audio').forEach(m => { try { m.pause(); m.removeAttribute('src'); m.load(); } catch (_) {} });
    fond.classList.remove('ouvert'); fond.classList.add('ferme'); setTimeout(() => fond.remove(), 200);
  };
  fond.addEventListener('click', (e) => { if (e.target === fond || e.target.closest('.fermer-fiche')) fermer(); });
  init?.(fond, fermer);
  return fermer;
}

function demander(titre, { placeholder = '', valeur = '', bouton = 'Valider', aide = '', majuscules = false } = {}) {
  return new Promise((ok) => {
    boite(`<h2>${esc(titre)}</h2>${aide ? `<p class="aide">${aide}</p>` : ''}
      <input class="champ ${majuscules ? 'code-saisie' : ''}" placeholder="${esc(placeholder)}" value="${esc(valeur)}" maxlength="80"
        ${majuscules ? 'autocapitalize="characters" autocomplete="off" spellcheck="false"' : ''}>
      <div class="rangee"><button class="bouton discret" data-a="non">Annuler</button>
      <button class="bouton" data-a="oui">${esc(bouton)}</button></div>`, (f, fermer) => {
      const champ = $('input', f);
      setTimeout(() => champ.focus(), 60);
      let fini = false;
      const fin = (v) => { if (fini) return; fini = true; fermer(); ok(v); };
      $('[data-a=non]', f).onclick = () => fin(null);
      $('[data-a=oui]', f).onclick = () => fin(champ.value.trim() || null);
      champ.onkeydown = (e) => { if (e.key === 'Enter') fin(champ.value.trim() || null); };
      f.addEventListener('click', (e) => { if (e.target === f) fin(null); });
    });
  });
}

function confirmer(texte, bouton = 'Supprimer') {
  return new Promise((ok) => {
    boite(`<p class="question">${texte}</p><div class="rangee"><button class="bouton discret" data-a="non">Annuler</button>
      <button class="bouton danger" data-a="oui">${esc(bouton)}</button></div>`, (f, fermer) => {
      $('[data-a=non]', f).onclick = () => { fermer(); ok(false); };
      $('[data-a=oui]', f).onclick = () => { fermer(); ok(true); };
    });
  });
}

// Petite image du clip (vers 0,3 s), gardée avec le clip et partagée avec les autres.
// Sur iPhone, une vidéo hors de la page ne se charge pas : on la met (invisible) dans la page et on la
// fait jouer sans le son ; l'image est prise dès qu'une vraie image est affichée.
export function imageVide(toile) {
  try {
    const p = document.createElement('canvas'); p.width = p.height = 8;
    const g = p.getContext('2d'); g.drawImage(toile, 0, 0, 8, 8);
    const d = g.getImageData(0, 0, 8, 8).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return false;
    return true; // rien n'a été dessiné (image transparente)
  } catch (_) { return false; }
}
function miniature(blob) {
  return new Promise((ok) => {
    const v = document.createElement('video');
    v.muted = true; v.defaultMuted = true; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    v.style.cssText = 'position:fixed;left:0;top:0;width:4px;height:4px;opacity:0.01;pointer-events:none;z-index:-1';
    document.body.appendChild(v);
    const url = URL.createObjectURL(blob);
    let fini = false, seek = false;
    const fin = (r) => {
      if (fini) return; fini = true;
      try { v.pause(); v.removeAttribute('src'); v.load(); } catch (_) {}
      v.remove(); URL.revokeObjectURL(url); ok(r);
    };
    const prendre = () => {
      if (fini || !v.videoWidth || v.readyState < 2) return;
      try {
        const c = document.createElement('canvas');
        const r = v.videoWidth / v.videoHeight || 0.75;
        c.height = 240; c.width = Math.round(240 * r);
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        if (imageVide(c)) return; // pas encore d'image décodée : on attend la suivante
        fin(c.toDataURL('image/jpeg', 0.72));
      } catch (_) { fin(null); }
    };
    const t = () => Math.min(0.3, (isFinite(v.duration) && v.duration > 0 ? v.duration : 1) / 2);
    v.ontimeupdate = () => { if (v.currentTime >= t() - 0.05) prendre(); };
    v.onseeked = () => { if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(prendre); else setTimeout(prendre, 60); };
    v.onloadeddata = () => {
      // si la lecture muette est refusée, on saute directement à 0,3 s
      v.play().catch(() => { if (!seek) { seek = true; v.currentTime = t(); } });
      setTimeout(() => { if (!fini && !seek) { seek = true; v.pause(); v.currentTime = t(); } }, 2500);
    };
    v.onerror = () => fin(null);
    setTimeout(() => { prendre(); fin(null); }, 12000);
    v.src = url; v.load();
  });
}

// Petite image qui manquait (vidéo filmée sur iPhone avant la 1.18, téléchargement…) : on la fabrique
// ici et on la partage pour que tout le monde la voie. Une vidéo à la fois, en arrière-plan.
const vignettesEnCours = new Set();
const poserTuile = (c) => {
  const im = document.querySelector(`.tuile[data-id="${c.id}"] .image`);
  if (im) { im.style.backgroundImage = `url(${c.miniature})`; im.innerHTML = ''; }
};
async function reparerVignettes(clipsSansImage, apres) {
  for (const c of clipsSansImage) {
    if (vignettesEnCours.has(c.id) || !c.blob || c.miniature) continue;
    vignettesEnCours.add(c.id);
    try {
      const m = await miniature(c.blob);
      if (!m) continue;
      const frais = (await local.clips.lire(c.id)) || c;
      if (frais.miniature) continue;
      frais.miniature = c.miniature = m; await local.clips.ecrire(frais);
      if (frais.envoye) nuage.poserMiniature(frais).catch(() => {});
      apres?.(frais);
    } finally { vignettesEnCours.delete(c.id); }
  }
}

const fondImage = (img) => img ? `style="background-image:url(${img})"` : '';

function mosaique(images, classe = 'mosaique') {
  const im = images.filter(Boolean).slice(0, 4);
  if (!im.length) return `<div class="${classe} vide-mosaique">${I.film}</div>`;
  return `<div class="${classe} n${im.length}">${im.map(x => `<i ${fondImage(x)}></i>`).join('')}</div>`;
}

// ---------- navigation (#/…, le bouton retour d'Android marche tout seul) ----------
function aller(route, remplacer = false) {
  if (remplacer) { history.replaceState(null, '', '#' + route); router(); }
  else location.hash = route;
}
window.addEventListener('hashchange', () => {
  document.querySelectorAll('.fond').forEach(f => { if (!f.querySelector('.montage-encours')) f.dispatchEvent(new MouseEvent('click')); });
  router();
});

async function router() {
  clearInterval(sonde); sonde = null; rafraichir = null;
  try { nettoyer?.(); } catch (_) {} nettoyer = null; veille = null;
  if (camera && !location.hash.endsWith('/camera')) { camera.fermer(); camera = null; }
  document.body.classList.remove('plein');
  const r = location.hash.replace(/^#/, '') || '/';
  if (!prenom) return ecranBienvenue();
  let m;
  if ((m = r.match(/^\/p\/([\w-]+)\/camera$/))) return ecranCamera(m[1]);
  if ((m = r.match(/^\/p\/([\w-]+)\/film$/))) return ecranLecture(m[1]);
  if ((m = r.match(/^\/p\/([\w-]+)\/montage$/))) return ecranMontage(m[1]);
  if ((m = r.match(/^\/p\/([\w-]+)\/video\/([\w-]+)$/))) return ecranMontage(m[1], m[2]);
  if ((m = r.match(/^\/p\/([\w-]+)\/video\/([\w-]+)\/film$/))) return ecranMontage(m[1], m[2], true);
  if ((m = r.match(/^\/p\/([\w-]+)$/))) return ecranProjet(m[1]);
  if (r === '/reglages') return ecranReglages();
  return ecranAccueil();
}

// ---------- écrans ----------
function ecranBienvenue() {
  app.innerHTML = `<main class="bienvenue">
    <div class="deco" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>
    <div class="bloc">
      <div class="logo">Instants</div>
      <p class="accroche">Filmez à plusieurs, chacun avec son téléphone.<br>Les clips se rangent tout seuls dans l'ordre où ils ont été pris, et deviennent un film.</p>
      <label class="etiquette" for="prenom">Comment tu t'appelles ?</label>
      <input class="champ" id="prenom" placeholder="Ton prénom" maxlength="40" autocomplete="given-name">
      <button class="bouton large" id="go">C'est parti</button>
    </div></main>`;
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
    const c = (await local.clips.duProjet(p.id)).filter(x => !x.retire);
    return { p, n: c.length, duree: c.filter(x => !x.horsFilm).reduce((s, x) => s + dureeEff(x), 0), images: c.slice(-4).map(x => x.miniature), dernier: c.at(-1)?.debut };
  }));
  const heure = new Date().getHours();
  const salut = heure < 5 || heure >= 18 ? 'Bonsoir' : 'Bonjour';
  app.innerHTML = `<header class="barre"><div class="logo petit">Instants</div>
      <button class="icone" id="reglages" aria-label="Réglages">${I.reglages}</button></header>
    <main class="accueil">
      <h1 class="salut">${salut} ${esc(prenom)}</h1>
      <p class="sous-titre">${infos.length ? 'Tes souvenirs à plusieurs' : 'Prêt pour un premier souvenir ?'}</p>
      ${!natif && /android/i.test(navigator.userAgent) && !localStorage.getItem('instants-sans-apk') ? `<div class="bandeau-apk">${I.telecharger}
        <span><b>L'appli Android</b><small>Plus pratique que le site</small></span>
        <a class="bouton petit" href="${APK}" download>Télécharger</a><button class="icone petit" id="sans-apk" aria-label="Masquer">${I.fermer}</button></div>` : ''}
      ${!nuage.actif() ? `<div class="bandeau">${I.alerte}<span>Hors ligne : les projets restent sur ce téléphone. <a href="#/reglages">Réglages</a></span></div>` : ''}
      <div class="actions-accueil">
        <button class="tuile-action principale" id="nouveau"><span class="rond">${I.plus}</span><b>Nouveau projet</b><small>Anniversaire, vacances…</small></button>
        <button class="tuile-action" id="rejoindre" ${nuage.actif() ? '' : 'disabled'}><span class="rond">${I.groupe}</span><b>Rejoindre</b><small>Avec un code</small></button>
      </div>
      ${infos.length ? `<h2 class="section">Projets</h2><div class="liste-projets">${infos.map(({ p, n, duree, images, dernier }) => `
        <a class="carte-projet" href="#/p/${p.id}">
          <div class="carte-image">${mosaique(images)}</div>
          <div class="carte-infos">
            <b>${esc(p.nom)}</b>
            <span>${pluriel(n, 'clip')} · ${dureeTxt(duree)}${dernier ? ` · ${esc(jourTxt(dernier))}` : ''}</span>
            ${p.gens?.length ? pileAvatars(p.gens) : p.distant ? '' : '<span class="etiquette-mini">sur ce téléphone</span>'}
          </div></a>`).join('')}</div>`
        : `<div class="vide">${I.film}<p>Crée un projet, puis envoie son code à la famille :<br>chacun filme de son côté, tout arrive au même endroit.</p></div>`}
    </main>`;
  $('#reglages').onclick = () => aller('/reglages');
  $('#sans-apk') && ($('#sans-apk').onclick = (e) => { localStorage.setItem('instants-sans-apk', '1'); e.target.closest('.bandeau-apk').remove(); });
  $('#nouveau').onclick = async () => {
    const nom = await demander('Nouveau projet', { placeholder: 'Ex. : Noël chez Mamie', bouton: 'Créer' });
    if (!nom) return;
    try {
      let p;
      if (nuage.actif()) {
        const d = await nuage.creerProjet(nom, prenom);
        p = { id: d.id, nom: d.nom, code: d.code, distant: true, creeLe: Date.now(), createur: d.cree_par, montageLibre: false, gens: [prenom] };
      } else p = { id: local.uuid(), nom, code: null, distant: false, creeLe: Date.now() };
      await local.projets.ecrire(p);
      aller('/p/' + p.id);
    } catch (e) { toast(e.message); }
  };
  $('#rejoindre').onclick = async () => {
    const code = await demander('Rejoindre un projet', { placeholder: 'CODE', bouton: 'Rejoindre', majuscules: true,
      aide: 'Demande le code à 6 caractères à la personne qui a créé le projet.' });
    if (!code) return;
    try {
      const d = await nuage.rejoindre(code, prenom);
      if (!(await local.projets.lire(d.id)))
        await local.projets.ecrire({ id: d.id, nom: d.nom, code: d.code, distant: true, creeLe: Date.now(), createur: d.cree_par, montageLibre: !!d.montage_libre });
      aller('/p/' + d.id);
    } catch (e) { toast(e.message); }
  };
}

const peutSupprimer = (p, c, monUid) => !p.distant || c.retire || !c.userId || c.userId === monUid || !!p.montageLibre;

async function ecranProjet(id) {
  const p = await local.projets.lire(id);
  if (!p) return aller('/', true);
  let monUid = await nuage.monId();

  const dessiner = async () => {
    const tous = await local.clips.duProjet(id);
    const ordre = await local.reglages.lire('ordre:' + id, null);
    const vue = (await local.reglages.lire('vue:' + id, null)) || 'heure';
    const liste = tous.filter(c => !c.retire);
    const enOrdre = ordonner(liste, ordre);
    const numeros = new Map(enOrdre.filter(c => !c.horsFilm).map((c, i) => [c.id, i + 1]));
    const retires = tous.filter(c => c.retire);
    const dansFilm = liste.filter(c => !c.horsFilm);
    // durée du film telle qu'il sortira : parties gardées, vitesse, chevauchement des transitions
    const rm = await reglagesMontage(id);
    const total = dansFilm.length ? chronologie(ordonner(dansFilm, rm.ordre), rm.trans).total * 1000 : 0;
    const taille = liste.reduce((s, c) => s + (c.taille || 0), 0);
    const attente = p.distant ? liste.filter(c => !c.envoye && !c.echec).length : 0;
    const echecs = p.distant ? liste.filter(c => c.echec).length : 0;
    const garde = await local.reglages.lire('film:' + id, null);
    const gens = p.gens || [];

    // regroupe par jour
    const jours = [];
    for (const c of liste) {
      const j = jourLong(c.debut);
      if (!jours.length || jours.at(-1).j !== j) jours.push({ j, clips: [] });
      jours.at(-1).clips.push(c);
    }
    const tuile = (c) => {
      const etat = !p.distant ? '' : c.echec ? `<span class="pastille rouge" title="${esc(c.echec)}">${I.alerte}</span>`
        : !c.envoye ? `<span class="pastille jaune envoi">${I.envoi}</span>`
        : !c.blob ? `<span class="pastille">${I.nuage}</span>` : '';
      const n = vue === 'film' && !c.retire ? numeros.get(c.id) : null;
      return `<button class="tuile ${c.horsFilm ? 'hors' : ''} ${c.retire ? 'retiree' : 'deplacable'} ${n ? 'numerote' : ''}" data-id="${c.id}" aria-label="Clip de ${esc(c.auteur)} à ${heureTxt(c.debut)}">
        ${n ? `<span class="num-film">${n}</span>` : ''}
        <span class="image" ${fondImage(c.miniature)}>${c.miniature ? '' : I.film}</span>
        ${avatar(c.auteur, 'mini')}${etat}
        ${c.retire ? '' : `<span class="tuile-retouche" data-retouche="${c.id}" role="button" aria-label="Retoucher cette vidéo">${I.ciseaux}</span>`}
        ${c.horsFilm ? `<span class="hors-film">${I.oeilBarre}</span>` : ''}
        <span class="bas-tuile"><span>${heureTxt(c.debut)}${c.heureApprox ? '≈' : ''}</span><span>${dureeCourte(dureeEff(c))}</span></span>
      </button>`;
    };

    app.innerHTML = `<div class="projet">
      <header class="couverture">
        <div class="couv-image">${mosaique(liste.slice(-4).map(c => c.miniature), 'mosaique fond-couv')}
        <div class="barre transparente"><a class="icone verre" href="#/" aria-label="Retour">${I.retour}</a>
          <button class="icone verre" id="menu" aria-label="Options">${I.plus3}</button></div></div>
        <div class="couv-texte">
          <h1>${esc(p.nom)}</h1>
          <p>${pluriel(dansFilm.length, 'clip')} · ${dureeTxt(total)} de film${taille ? ` · ${tailleTxt(taille)}` : ''}</p>
          <div class="couv-ligne">
            ${gens.length ? pileAvatars(gens, 6) : ''}
            ${p.distant ? `<button class="puce-code" id="code" aria-label="Envoyer le code d'invitation">${I.partager}<span>${esc(p.code)}</span></button>` : '<span class="etiquette-mini">sur ce téléphone</span>'}
            ${p.montageLibre ? `<span class="etiquette-mini libre">${I.ciseaux} montage libre</span>` : ''}
          </div>
        </div>
      </header>
      <main class="contenu">
        ${attente || echecs ? `<div class="bandeau">${attente ? `${I.envoi}<span>${pluriel(attente, 'clip')} en cours d'envoi…</span>` : ''}${echecs ? `${I.alerte}<span>${pluriel(echecs, 'clip')} non envoyé${echecs > 1 ? 's' : ''} (trop lourd ?)</span>` : ''}</div>` : ''}
        ${garde?.blob ? `<button class="bandeau film-garde" id="dernier-film">${I.film}<span><b>Dernier film</b><small>${esc(garde.nom)} · ${tailleTxt(garde.blob.size)} · ${new Date(garde.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} à ${heureTxt(garde.date)}</small></span>${I.lecture}</button>` : ''}
        ${liste.length > 1 ? `<div class="vue-projet"><div class="segments" id="vue">
            <button data-v="heure" class="${vue === 'heure' ? 'actif' : ''}">${I.horloge} Par heure</button>
            <button data-v="film" class="${vue === 'film' ? 'actif' : ''}">${I.film} Ordre du film</button></div>
          <p class="aide petit">${I.poignee} Appui long sur une vidéo, puis glisse-la pour changer sa place dans le film.</p></div>` : ''}
        ${!liste.length ? '' : vue === 'film'
          ? `<h2 class="jour sans-maj">Ordre du film ${ordrePerso(enOrdre) ? `<button class="puce" id="ordre-heure">${I.remettre} Ordre des heures</button>` : '<small>· celui des heures de prise</small>'}</h2>
             <div class="grille-clips">${enOrdre.map(tuile).join('')}</div>`
          : jours.map(({ j, clips }) => `<h2 class="jour">${esc(j)}</h2><div class="grille-clips">${clips.map(tuile).join('')}</div>`).join('')}
        ${liste.length ? '' : `<div class="vide">${I.camera}<p>Pas encore de clip.<br>Appuie sur <b>Filmer</b> et maintiens le gros bouton rond pour enregistrer.</p></div>`}
        ${retires.length ? `<h2 class="jour sans-maj">Retirés du projet <small>· gardés sur ce téléphone</small></h2>
          <div class="grille-clips">${retires.map(c => tuile(c)).join('')}</div>` : ''}
        <div class="espace-dock"></div>
      </main>
      <nav class="dock">
        <label class="dock-bouton">${I.importer}<span>Importer</span><input type="file" accept="video/*" multiple id="importer" hidden></label>
        <button class="dock-bouton" id="editer" ${liste.length ? '' : 'disabled'}>${I.ciseaux}<span>Montage</span></button>
        <button class="dock-filmer" id="filmer" aria-label="Filmer"><span></span></button>
        <button class="dock-bouton" id="voir" ${dansFilm.length ? '' : 'disabled'}>${I.lecture}<span>Regarder</span></button>
        <button class="dock-bouton" id="monter" ${dansFilm.length ? '' : 'disabled'}>${I.film}<span>Film</span></button>
      </nav></div>`;
    $('#filmer').onclick = () => aller(`/p/${id}/camera`);
    $('#voir').onclick = () => aller(`/p/${id}/film`);
    $('#editer').onclick = () => aller(`/p/${id}/montage`);
    $('#monter').onclick = () => creerFilm(p);
    $('#dernier-film') && ($('#dernier-film').onclick = () => montrerFilm(p, garde.blob, garde.nom, garde.seul));
    $('#importer').onchange = (e) => importer(p, [...e.target.files]);
    $('#menu').onclick = () => menuProjet(p, monUid);
    $('#code') && ($('#code').onclick = async () => {
      const texte = `Rejoins « ${p.nom} » sur Instants pour ajouter tes vidéos ! Code : ${p.code}\nhttps://elradiateur.github.io/instants/`;
      try { if (navigator.share) { window.dispatchEvent(new Event('instants-dialogue')); await navigator.share({ text: texte }); } else { await navigator.clipboard.writeText(p.code); toast('Code copié'); } }
      catch (_) {}
    });
    $('#vue') && $('#vue').addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      await local.reglages.ecrire('vue:' + id, b.dataset.v); dessiner();
    });
    $('#ordre-heure') && ($('#ordre-heure').onclick = async () => {
      await local.reglages.ecrire('ordre:' + id, null); dessiner(); toast("Le film suit de nouveau l'heure de prise");
    });
    triAuDoigt($('main.contenu'), '.tuile.deplacable', async (ids) => {
      const chrono = [...liste].sort((a, b) => a.debut - b.debut).map(c => c.id);
      const pareil = ids.length === chrono.length && ids.every((x, i) => x === chrono[i]);
      await local.reglages.ecrire('ordre:' + id, pareil ? null : ids);
      if (vue !== 'film') { await local.reglages.ecrire('vue:' + id, 'film'); toast("Nouvel ordre du film : il ne suit plus l'heure de prise"); }
      dessiner();
    });
    $$('.tuile').forEach(el => el.onclick = (e) => {
      if (e.target.closest('.tuile-retouche')) return aller(`/p/${id}/video/${el.dataset.id}`);
      ficheClip(p, tous.find(c => c.id === el.dataset.id), monUid);
    });
  };

  const synchro = async () => {
    if (!p.distant || !nuage.actif() || !navigator.onLine) return;
    try {
      await nuage.envoyerEnAttente(() => rafraichir?.());
      await nuage.recevoir(p, prenom);
      const g = (await nuage.membres(id)).map(m => m.prenom);
      if (JSON.stringify(g) !== JSON.stringify(p.gens)) { p.gens = g; await local.projets.ecrire(p); }
      monUid = await nuage.monId();
      if (rafraichir === dessiner) dessiner();
    } catch (e) { console.warn(e); }
  };
  rafraichir = dessiner;
  await dessiner();
  // vignettes manquantes des vidéos déjà sur ce téléphone (iPhone avant la 1.18, vidéos récupérées…)
  local.clips.duProjet(id).then(t => reparerVignettes(t.filter(c => c.blob && !c.miniature && !c.retire), poserTuile));
  synchro();
  sonde = setInterval(synchro, 20000);
}

const typeLecture = (c) => ((c.mime || c.blob?.type || 'video/mp4').split(';')[0].trim() || 'video/mp4');
// vidéo à lire : avec un type simple (« video/mp4 ») que tous les téléphones acceptent
const blobLecture = (c, b = c.blob) => b.type === typeLecture(c) ? b : new Blob([b], { type: typeLecture(c) });

function ficheClip(p, c, monUid) {
  if (!c) return;
  const moi = !c.userId || c.userId === monUid;
  const suppr = peutSupprimer(p, c, monUid);
  const corrigible = !c.retire && (!p.distant || moi || p.montageLibre);
  boite(`<div class="apercu-cadre"><video class="apercu" controls playsinline ${c.miniature ? `poster="${c.miniature}"` : ''}></video>
      <div class="video-etat" id="video-etat"><span class="roue"></span><span>${c.blob ? 'Chargement…' : 'Récupération de la vidéo…'}</span></div></div>
    <div class="fiche-entete">${avatar(c.auteur)}<div><b>${esc(c.auteur)}</b>
      <span>${esc(jourLong(c.debut))} à ${heureSec(c.debut)}${c.heureApprox ? ' (heure approximative)' : ''} · ${Math.abs(dureeEff(c) - c.dureeMs) > 50 ? `${dixiemes(dureeEff(c))} gardées sur ${dixiemes(c.dureeMs)}` : dureeTxt(c.dureeMs)}</span></div></div>
    ${corrigible ? `<button class="ligne-heure" data-a="heure">${I.horloge}<span><b>${heureSec(c.debut)}</b><small>${esc(origineHeure(c))}</small></span><em>Modifier l'heure</em></button>` : ''}
    ${c.retire ? `<p class="aide">Ce clip a été retiré du projet par quelqu'un d'autre. Ta vidéo d'origine est gardée sur ce téléphone.</p>
      <button class="bouton large" data-a="remettre">${I.remettre} Le remettre dans le projet</button>`
    : `<a class="bouton large" href="#/p/${p.id}/video/${c.id}" data-a="retoucher">${I.ciseaux} Retoucher cette vidéo</a>
      <button class="bouton large secondaire" data-a="film">${c.horsFilm ? `${I.oeil} Remettre dans le film` : `${I.oeilBarre} Ne pas mettre dans le film`}</button>`}
    ${suppr ? `<button class="bouton large danger-doux" data-a="suppr">${I.poubelle} Supprimer${p.distant && !c.retire ? ' pour tout le monde' : ''}</button>` : ''}
    ${!suppr ? `<p class="aide petit">${I.verrou} Seul·e ${esc(c.auteur)} peut supprimer ce clip, sauf si le créateur du projet active le « montage libre ».</p>` : ''}
    ${!moi && suppr && p.distant && !c.retire ? `<p class="aide petit">Montage libre : ${esc(c.auteur)} gardera sa vidéo d'origine sur son téléphone.</p>` : ''}`, async (f, fermer) => {
    $('[data-a=retoucher]', f) && ($('[data-a=retoucher]', f).onclick = () => fermer());
    $('[data-a=heure]', f) && ($('[data-a=heure]', f).onclick = () => { fermer(); modifierHeure(p, c, monUid); });
    $('[data-a=film]', f) && ($('[data-a=film]', f).onclick = async () => {
      const frais = (await local.clips.lire(c.id)) || c; // le montage a pu changer chez quelqu'un d'autre entre-temps
      frais.horsFilm = !c.horsFilm; c.horsFilm = frais.horsFilm; await local.clips.ecrire(frais); fermer(); rafraichir?.();
      toast(c.horsFilm ? `Ce clip ne sera pas dans le film${p.distant ? ' (pour tout le monde)' : ''}` : 'Clip remis dans le film');
    });
    $('[data-a=remettre]', f) && ($('[data-a=remettre]', f).onclick = async () => {
      await nuage.remettre(c); fermer(); rafraichir?.(); nuage.envoyerEnAttente(() => rafraichir?.());
    });
    $('[data-a=suppr]', f) && ($('[data-a=suppr]', f).onclick = async () => {
      const texte = c.retire ? 'Supprimer définitivement ta vidéo d\'origine de ce téléphone ?'
        : p.distant ? `Supprimer ce clip${moi ? '' : ` de ${esc(c.auteur)}`} pour tout le monde ?` : 'Supprimer ce clip ?';
      if (!(await confirmer(texte))) return;
      try { await (p.distant ? nuage.supprimer(c) : local.clips.supprimer(c.id)); fermer(); rafraichir?.(); }
      catch (e) { toast(e.message, 4500); }
    });
    const etat = $('#video-etat', f);
    const dire = (txt) => { etat.innerHTML = `${I.alerte}<span>${txt}</span>`; etat.classList.add('erreur'); };
    try {
      const blob = c.blob || await nuage.telecharger(c);
      // fermée entre-temps ? (pas « ouvert » : la classe n'arrive qu'après l'animation, trop tard pour une vidéo déjà là)
      if (!f.isConnected || f.classList.contains('ferme')) return;
      const v = $('video', f);
      let copie = false;
      const brancher = (b) => {
        if (v.src) URL.revokeObjectURL(v.src.split('#')[0]);
        // #t=0.001 : l'iPhone affiche alors la première image au lieu d'un cadre noir
        v.src = URL.createObjectURL(b) + '#t=0.001';
      };
      v.onloadeddata = () => {
        etat.hidden = true;
        v.play().catch(() => { v.muted = true; v.play().catch(() => {}); }); // sans le son si le téléphone refuse
        if (!c.miniature) reparerVignettes([c], poserTuile);
      };
      v.onerror = async () => {
        // vidéo gardée dans le téléphone parfois illisible telle quelle (iPhone) : on la recopie une fois
        if (!copie) { copie = true; try { brancher(new Blob([await blob.arrayBuffer()], { type: typeLecture(c) })); return; } catch (_) {} }
        const code = v.error?.code;
        dire(code === 4 ? `Ce téléphone ne sait pas lire cette vidéo (${esc((c.mime || '?').split(';')[0])}).`
          : `La vidéo n'a pas pu être lue (erreur ${code || '?'}).`);
      };
      brancher(blobLecture(c, blob));
    } catch (e) { dire(esc(e.message || 'Vidéo introuvable')); }
  }, 'fiche');
}

async function ajouterClip(p, { blob, mime, debut, dureeMs, heureApprox = false, importe = false, sourceHeure = null, image = null }) {
  const c = {
    id: local.uuid(), projetId: p.id, debut, dureeMs, mime, taille: blob.size, auteur: prenom,
    userId: await nuage.monId(), heureApprox, blob, envoye: false, chemin: null, miniature: null, importe, sourceHeure,
  };
  c.miniature = image || await miniature(blob); // avant l'envoi : les autres verront la vignette
  await local.clips.ecrire(c);
  rafraichir?.();
  if (p.distant) nuage.envoyerEnAttente(() => rafraichir?.());
  return c;
}

async function importer(p, fichiers) {
  let n = 0, approx = 0;
  for (const f of fichiers) {
    if (f.size > 50 * 1024 * 1024 && p.distant) { toast(`« ${f.name} » dépasse 50 Mo : raccourcis-le avant de l'importer.`, 5000); continue; }
    const dureeMs = await dureeFichier(f);
    if (!dureeMs) { toast(`« ${f.name} » n'est pas une vidéo lisible ici.`); continue; }
    // l'heure inscrite par le téléphone ou l'appareil photo ; à défaut la date du fichier (≈ fin de la prise)
    const lu = await heureDePrise(f, dureeMs);
    const debut = lu ? lu.debut : (f.lastModified || Date.now()) - dureeMs;
    await ajouterClip(p, { blob: f, mime: f.type || 'video/mp4', debut, dureeMs, heureApprox: !lu, importe: true, sourceHeure: lu ? lu.source : 'fichier' });
    n++; if (!lu) approx++;
  }
  if (n) toast(`${pluriel(n, 'vidéo')} ajoutée${n > 1 ? 's' : ''} · ${!approx ? "heure lue dans la vidéo" : approx === n ? 'heure approximative ≈ : touche une vidéo pour la corriger' : `heure approximative pour ${approx} : touche-la pour la corriger`}`, 4500);
  rafraichir?.();
}

function origineHeure(c) {
  if (c.heureLocale) return 'corrigée sur ce téléphone seulement';
  return { iphone: "lue dans la vidéo (iPhone)", video: 'lue dans la vidéo', fichier: 'approximative : date du fichier', manuelle: 'corrigée à la main' }[c.sourceHeure]
    || (c.heureApprox ? 'approximative' : c.importe ? 'lue dans la vidéo' : 'filmée avec Instants');
}

// Corriger l'heure de prise (vidéo importée, appareil photo mal réglé…). Avec l'option de décaler d'autant ses autres vidéos importées.
async function modifierHeure(p, c, monUid) {
  const versChamp = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  const tous = (await local.clips.duProjet(p.id)).filter(x => !x.retire);
  const miens = (x) => !p.distant || !x.userId || x.userId === monUid || p.montageLibre;
  const autres = tous.filter(x => x.id !== c.id && x.auteur === c.auteur && (x.importe || x.heureApprox) && miens(x));
  boite(`<h2>Heure de la prise</h2>
    <p class="aide">Clip de ${esc(c.auteur)} · heure ${esc(origineHeure(c))}. Les vidéos du film sont rangées dans l'ordre de leur heure.</p>
    <input type="datetime-local" step="1" class="champ" id="h-val" value="${versChamp(c.debut)}">
    <div class="h-decalages">${[['-3600', '−1 h'], ['-60', '−1 min'], ['60', '+1 min'], ['3600', '+1 h']].map(([v, n]) => `<button class="puce" data-dec="${v}">${n}</button>`).join('')}</div>
    ${autres.length ? `<label class="option-ligne"><div><b>Décaler aussi ${autres.length > 1 ? `les ${autres.length} autres vidéos` : "l'autre vidéo"}</b><span>importée${autres.length > 1 ? 's' : ''} par ${esc(c.auteur)}, du même écart (appareil photo pas à l'heure)</span></div>
      <span class="interrupteur"><input type="checkbox" id="h-tous"><i></i></span></label>` : ''}
    <div class="rangee"><button class="bouton discret" data-a="non">Annuler</button><button class="bouton" data-a="oui">Enregistrer</button></div>`, (f, fermer) => {
    const champ = $('#h-val', f);
    $$('[data-dec]', f).forEach(b => b.onclick = () => {
      const t = new Date(champ.value).getTime();
      if (Number.isFinite(t)) champ.value = versChamp(t + Number(b.dataset.dec) * 1000);
    });
    $('[data-a=non]', f).onclick = fermer;
    $('[data-a=oui]', f).onclick = async () => {
      const t = new Date(champ.value).getTime();
      if (!Number.isFinite(t)) return toast("Cette heure n'est pas valable");
      const ecart = t - c.debut;
      if (!ecart) return fermer();
      const cibles = [c, ...($('#h-tous', f)?.checked ? autres : [])];
      for (const x of cibles) {
        x.debut += ecart; x.heureApprox = false; x.sourceHeure = 'manuelle'; x.heureLocale = false;
        if (p.distant && x.envoye) x.heureAEnvoyer = true;
        await local.clips.ecrire(x);
      }
      // un ordre choisi à la main ne doit pas garder ces vidéos à leur ancienne place : elles reprennent celle de leur heure
      const ordre = await local.reglages.lire('ordre:' + p.id, null);
      if (ordre) await local.reglages.ecrire('ordre:' + p.id, ordre.filter(id => !cibles.some(x => x.id === id)));
      fermer(); rafraichir?.();
      toast(cibles.length > 1 ? `${pluriel(cibles.length, 'vidéo')} décalée${cibles.length > 1 ? 's' : ''}` : 'Heure modifiée');
      if (p.distant) nuage.envoyerEnAttente(() => rafraichir?.());
    };
  });
}

function menuProjet(p, monUid) {
  const createur = p.distant && p.createur && p.createur === monUid;
  boite(`<h2>${esc(p.nom)}</h2>
    ${p.distant ? `<div class="option-ligne">
      <div><b>${I.ciseaux} Montage libre</b><span>${createur ? 'Tout le monde peut supprimer les clips de tout le monde, pour faire le tri ensemble.' : p.montageLibre ? 'Activé par le créateur du projet : tout le monde peut supprimer tous les clips.' : 'Désactivé : chacun ne supprime que ses clips. Seul le créateur du projet peut l\'activer.'}</span></div>
      ${createur ? `<label class="interrupteur"><input type="checkbox" id="libre" ${p.montageLibre ? 'checked' : ''}><i></i></label>` : `<span class="etat-texte">${p.montageLibre ? 'oui' : 'non'}</span>`}
    </div>` : ''}
    <button class="ligne-menu" data-a="sauver">${I.sauver}<span>Sauvegarder toutes les vidéos d'origine</span></button>
    ${!p.distant || createur ? `<button class="ligne-menu" data-a="renommer">${I.crayon}<span>Renommer</span></button>` : ''}
    <button class="ligne-menu rouge" data-a="suppr">${p.distant ? `${I.sortir}<span>Quitter le projet</span>` : `${I.poubelle}<span>Supprimer le projet</span>`}</button>`, (f, fermer) => {
    $('#libre', f) && ($('#libre', f).onchange = async (e) => {
      try {
        await nuage.reglerMontageLibre(p, e.target.checked);
        toast(p.montageLibre ? 'Montage libre activé : tout le monde peut supprimer les clips' : 'Montage libre désactivé');
        rafraichir?.();
      } catch (err) { e.target.checked = !e.target.checked; toast(err.message); }
    });
    $('[data-a=renommer]', f) && ($('[data-a=renommer]', f).onclick = async () => {
      fermer();
      const nom = await demander('Renommer', { valeur: p.nom, bouton: 'Renommer' });
      if (!nom) return;
      p.nom = nom; await local.projets.ecrire(p); rafraichir?.();
      if (p.distant && nuage.actif()) nuage.renommer(p.id, nom).catch(() => {});
    });
    $('[data-a=sauver]', f).onclick = async () => {
      fermer();
      try {
        const liste = (await toutTelecharger(p.id)).filter(c => c.blob);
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

// Télécharge les vidéos des autres (affiche la progression). Ne renvoie que les clips du projet.
async function toutTelecharger(projetId, surProgres, continuer = () => true) {
  const liste = (await local.clips.duProjet(projetId)).filter(c => !c.retire);
  const manque = liste.filter(c => !c.blob);
  let fait = 0;
  for (const c of manque) {
    if (!continuer()) throw new Error('arrêté');
    surProgres?.(fait / manque.length, `Récupération des vidéos ${fait + 1} / ${manque.length}`);
    await nuage.telecharger(c);
    if (!c.miniature) reparerVignettes([c]);
    fait++;
  }
  return liste;
}

async function ecranCamera(id) {
  const p = await local.projets.lire(id);
  if (!p) return aller('/', true);
  document.body.classList.add('plein');
  app.innerHTML = `<div class="camera">
    <video id="vue" playsinline muted autoplay></video>
    <div class="haut"><a class="icone verre" href="#/p/${id}" aria-label="Terminer">${I.fermer}</a>
      <span class="compteur" id="compteur">${esc(p.nom)}</span>
      <button class="icone verre" id="tourner" aria-label="Changer de caméra">${I.tourner}</button></div>
    <div class="bas"><div class="chrono" id="chrono"></div>
      <div class="rangee-camera">
        <span class="derniere" id="derniere"></span>
        <button class="declencheur" id="rec" aria-label="Maintenir pour filmer">
          <svg class="anneau" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46"/></svg><span></span></button>
        <a class="fini" href="#/p/${id}" id="fini" hidden>${I.coche}</a>
      </div>
      <p class="consigne" id="consigne">Maintiens pour filmer · glisse vers le haut pour zoomer</p></div>
    <div class="zoom-camera" id="zoom" hidden></div>
    <div class="erreur" id="erreur" hidden></div></div>`;
  camera = new Camera($('#vue'));
  let n = 0, minuterie = null, bloque = false;
  try { await camera.ouvrir('environment'); }
  catch (e) { const er = $('#erreur'); er.hidden = false; er.innerHTML = `${I.camera}<p>${esc(e.message)}</p><a class="bouton" href="#/p/${id}">Retour</a>`; return; }

  const rec = $('#rec');
  const anneau = $('.anneau circle');
  const debut = (e) => {
    e.preventDefault();
    if (bloque || camera.rec) return;
    camera.demarrer(nuage.maintenant);
    rec.classList.add('actif'); navigator.vibrate?.(15);
    $('#consigne').textContent = 'Relâche pour couper';
    minuterie = setInterval(() => {
      const d = camera.duree;
      $('#chrono').textContent = dureeCourte(d);
      anneau.style.strokeDashoffset = String(289 * (1 - Math.min(1, d / 60000)));
      if (d > 60000) fin(); // un clip = 1 min max (limite de 50 Mo par vidéo en ligne)
    }, 100);
  };
  const fin = async () => {
    if (!camera?.rec) return;
    clearInterval(minuterie); bloque = true;
    rec.classList.remove('actif');
    anneau.style.strokeDashoffset = '289';
    $('#consigne').textContent = 'Maintiens pour filmer';
    $('#chrono').textContent = '';
    const r = await camera.arreter();
    bloque = false;
    if (!r) return;
    const c = await ajouterClip(p, r);
    n++;
    $('#compteur').textContent = `${pluriel(n, 'clip')} filmé${n > 1 ? 's' : ''}`;
    const d = $('#derniere'); d.style.backgroundImage = c.miniature ? `url(${c.miniature})` : ''; d.textContent = n; d.classList.add('vu');
    $('#fini').hidden = false;
  };
  veille = () => fin();
  // Zoom façon Snap : en gardant le doigt sur le bouton, on le glisse vers le haut ; ou on pince l'écran à deux doigts.
  const pastille = $('#zoom'); let cacher = null;
  const montrerZoom = (z) => {
    pastille.hidden = false; pastille.textContent = `${z.toFixed(1).replace('.', ',')}×`;
    clearTimeout(cacher); cacher = setTimeout(() => { if (camera.z <= 1.01) pastille.hidden = true; }, 1200);
  };
  let glisse = null;
  rec.addEventListener('pointerdown', (e) => { rec.setPointerCapture?.(e.pointerId); glisse = { y: e.clientY, z: camera.z }; debut(e); });
  rec.addEventListener('pointermove', (e) => {
    if (!glisse) return;
    const monte = glisse.y - e.clientY; // en pixels, vers le haut
    if (Math.abs(monte) < 12 && camera.z === glisse.z) return;
    const course = window.innerHeight * 0.45; // monter de presque la moitié de l'écran = zoom maximum
    montrerZoom(camera.zoomer(glisse.z + Math.max(-glisse.z, monte - 12) / course * (camera.zMax - 1)));
  });
  const lacher = () => { glisse = null; fin(); };
  rec.addEventListener('pointerup', lacher);
  rec.addEventListener('pointercancel', lacher);
  let pince = null;
  const ecart = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const ecran = $('.camera');
  ecran.addEventListener('touchstart', (e) => { if (e.touches.length === 2) pince = { d: ecart(e.touches), z: camera.z }; }, { passive: true });
  ecran.addEventListener('touchmove', (e) => {
    if (!pince || e.touches.length < 2) return;
    e.preventDefault();
    montrerZoom(camera.zoomer(pince.z * ecart(e.touches) / pince.d));
  }, { passive: false });
  ecran.addEventListener('touchend', (e) => { if (e.touches.length < 2) pince = null; });
  rec.addEventListener('contextmenu', (e) => e.preventDefault());
  $('#tourner').onclick = async () => { if (!camera.rec) try { await camera.retourner(); pastille.hidden = true; } catch (e) { toast(e.message); } };
}

async function ecranLecture(id) {
  const p = await local.projets.lire(id);
  if (!p) return aller('/', true);
  document.body.classList.add('plein');
  app.innerHTML = `<div class="lecteur"><video id="lv" playsinline autoplay></video>
    <div class="progres-lecture" id="barres"></div>
    <div class="haut lecteur-haut"><span class="qui" id="info"></span><a class="icone verre" href="#/p/${id}" aria-label="Fermer">${I.fermer}</a></div>
    <div class="attente" id="att"><span class="roue"></span><span id="att-texte">Préparation…</span></div></div>`;
  let liste, parti = false;
  nettoyer = () => { parti = true; };
  const ici = () => !parti;
  const rm = await reglagesMontage(id);
  try { liste = avecTransitions(ordonner((await toutTelecharger(id, (_, t) => { $('#att-texte') && ($('#att-texte').textContent = t); }, ici)).filter(c => !c.horsFilm), rm.ordre), rm.trans); }
  catch (e) { if (ici()) $('#att-texte').textContent = e.message; return; }
  if (!ici()) return; // on a fermé pendant la récupération
  $('#att').remove();
  if (!liste.length) return aller('/p/' + id, true);
  $('#barres').innerHTML = liste.map(() => '<i><b></b></i>').join('');
  const v = $('#lv');
  const urls = liste.map(c => URL.createObjectURL(blobLecture(c)));
  nettoyer = () => { v.onended = v.onerror = v.ontimeupdate = null; v.pause(); v.removeAttribute('src'); v.load(); urls.forEach(u => URL.revokeObjectURL(u)); };
  let i = 0;
  const jouer = (k) => {
    i = k;
    if (i >= liste.length) { urls.forEach(URL.revokeObjectURL); return aller('/p/' + id, true); }
    const c = liste[i];
    $('#info').innerHTML = `${avatar(c.auteur)}<span><b>${esc(c.auteur)}</b><small>${heureTxt(c.debut)}</small></span>`;
    $$('#barres b').forEach((b, j) => b.style.width = j < i ? '100%' : '0');
    const vol = c.volume ?? 1;
    v.muted = vol === 0; v.volume = Math.min(1, vol);
    v.style.opacity = '0';
    v.src = urls[i];
    v.onplaying = () => { v.style.opacity = '1'; };
    v.onloadedmetadata = () => {
      if (c.coupeDebut) v.currentTime = c.coupeDebut / 1000;
      const r = angle(c), { s } = tailleTournee(v, r, v.clientWidth, v.clientHeight);
      v.style.rotate = r ? `${r}deg` : ''; v.style.scale = r ? String(s) : '';
    };
    v.playbackRate = vit(c); v.defaultPlaybackRate = vit(c);
    v.play().catch(() => {});
  };
  v.style.transition = 'opacity .25s';
  const suivant = () => { const c = liste[i]; if (c && c.transition !== 'aucune') { v.style.opacity = '0'; setTimeout(() => jouer(i + 1), 220); } else jouer(i + 1); };
  v.onended = suivant;
  v.onerror = () => jouer(i + 1);
  v.ontimeupdate = () => {
    const c = liste[i]; if (!c) return;
    const d = (c.coupeDebut || 0) / 1000, f = (c.coupeFin ?? c.dureeMs) / 1000;
    const b = $$('#barres b')[i]; if (b) b.style.width = `${Math.min(100, Math.max(0, (v.currentTime - d) / Math.max(0.1, f - d) * 100))}%`;
    if (c.coupeFin != null && v.currentTime >= f && !v.paused) { v.pause(); suivant(); }
  };
  v.onclick = (e) => { if (e.clientX < innerWidth / 3) jouer(Math.max(0, i - 1)); else jouer(i + 1); };
  jouer(0);
}


// ---------- montage avancé ----------
const VOLUMES = [{ v: 0, n: 'Muet' }, { v: 0.35, n: 'Faible' }, { v: 1, n: 'Normal' }, { v: 1.6, n: 'Fort' }];
const vit = (c) => c?.vitesse || 1; // 0,5 ralenti … 3 très rapide
const VITESSES = [0.5, 1, 1.5, 2, 3];
const texteVitesse = (v) => `${String(v).replace('.', ',')}×`;
const dureeEff = (c) => Math.max(0, (c.coupeFin ?? c.dureeMs) - (c.coupeDebut || 0)) / vit(c);
// Vidéo tournée de 90° : on la réduit pour qu'elle tienne dans son cadre (W × H).
function tailleTournee(el, r, W, H) {
  const vw = el.videoWidth || W, vh = el.videoHeight || H;
  const f = Math.min(W / vw, H / vh), dw = vw * f, dh = vh * f;
  const cote = r === 90 || r === 270, s = cote ? Math.min(W / dh, H / dw) : 1;
  return { s, RW: (cote ? dh : dw) * s, RH: (cote ? dw : dh) * s };
}
const angle = (c) => (((c?.rotation || 0) % 360) + 360) % 360;
const texteVolume = (v) => v === 0 ? 'Muet' : `${Math.round(v * 100)} %`;
const volNom = (v) => (VOLUMES.reduce((a, b) => Math.abs(b.v - (v ?? 1)) < Math.abs(a.v - (v ?? 1)) ? b : a)).n;
const mixageDefaut = { mode: 'melange', volume: 0.3 };

function blocMusique(musique, mixage) {
  return `<div class="carte-musique">
      <span class="rond">${I.musique}</span>
      <div class="musique-texte"><b class="m-nom">${musique ? esc(musique.nom) : 'Aucune musique'}</b><small>${musique ? 'Musique du film' : 'Un fichier MP3, M4A… de ton téléphone'}</small></div>
      <label class="bouton petit secondaire">${musique ? 'Changer' : 'Choisir'}<input type="file" accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.flac" class="m-fichier" hidden></label>
      ${musique ? `<button class="icone petit m-retirer" aria-label="Retirer la musique">${I.fermer}</button>` : ''}
    </div>
    <div class="m-reglages" ${musique ? '' : 'hidden'}>
      <div class="segments" data-nom="mode">
        <button data-v="melange" class="${mixage.mode !== 'remplacer' ? 'actif' : ''}">Sous les voix<small>on entend aussi les vidéos</small></button>
        <button data-v="remplacer" class="${mixage.mode === 'remplacer' ? 'actif' : ''}">Musique seule<small>le son des vidéos s'efface</small></button></div>
      <label class="curseur"><span>${I.musique} Volume</span><input type="range" min="0" max="150" step="5" value="${Math.round(mixage.volume * 100)}" class="m-volume"><b class="m-volume-val">${Math.round(mixage.volume * 100)} %</b></label>
    </div>`;
}

// Branche les contrôles de musique d'un conteneur ; surChangement(musique, mixage) à chaque modif.
function brancherMusique(el, p, etat, surChangement, cle = p.id) {
  const maj = () => surChangement?.(etat.musique, etat.mixage);
  const redessiner = () => {
    el.querySelector('.bloc-musique').innerHTML = blocMusique(etat.musique, etat.mixage);
    brancherMusique(el, p, etat, surChangement, cle);
  };
  $('.m-fichier', el).onchange = async (e) => {
    const fi = e.target.files[0]; if (!fi) return;
    etat.musique = { blob: fi, nom: fi.name };
    await local.reglages.ecrire('musique:' + cle, etat.musique);
    redessiner(); maj();
  };
  $('.m-retirer', el) && ($('.m-retirer', el).onclick = async () => {
    etat.musique = null; await local.reglages.ecrire('musique:' + cle, null); redessiner(); maj();
  });
  const seg = $('.bloc-musique .segments', el);
  seg && seg.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('button', seg).forEach(x => x.classList.toggle('actif', x === b));
    etat.mixage.mode = b.dataset.v; await local.reglages.ecrire('mixage:' + cle, etat.mixage); maj();
  });
  const vol = $('.m-volume', el);
  vol && (vol.oninput = async () => {
    etat.mixage.volume = vol.value / 100; $('.m-volume-val', el).textContent = `${vol.value} %`;
    await local.reglages.ecrire('mixage:' + cle, etat.mixage); maj();
  });
}

// ---------- ordre et transitions (par projet ; partagés avec tout le monde dans un projet en ligne, voir nuage.js) ----------
const NOMS_TRANSITIONS = { aucune: 'Aucune', fondu: 'Fondu', noir: 'Fondu au noir', blanc: 'Flash blanc', glisser: 'Glisser',
  balayage: 'Balayage', cercle: 'Cercle', zoom: 'Zoom', hasard: 'Au hasard' };
const DUREES_TRANSITION = [{ v: 0.35, n: 'Rapide' }, { v: 0.6, n: 'Moyenne' }, { v: 1, n: 'Lente' }];
const transitionsDefaut = () => ({ type: 'fondu', duree: 0.6, raccords: {} });
const cleRaccord = (a, b) => `${a.id}>${b.id}`;

async function reglagesMontage(id) {
  return {
    ordre: await local.reglages.lire('ordre:' + id, null),
    trans: { ...transitionsDefaut(), ...(await local.reglages.lire('transitions:' + id, {})) },
  };
}

// Range les clips dans l'ordre choisi ; un clip arrivé depuis se place après celui pris juste avant lui.
function ordonner(clips, ordre) {
  const chrono = [...clips].sort((a, b) => a.debut - b.debut);
  if (!ordre?.length) return chrono;
  const rang = new Map(ordre.map((x, i) => [x, i]));
  const res = chrono.filter(c => rang.has(c.id)).sort((a, b) => rang.get(a.id) - rang.get(b.id));
  chrono.forEach((c, i) => {
    if (rang.has(c.id)) return;
    const avant = chrono.slice(0, i).reverse().find(x => res.includes(x));
    res.splice(avant ? res.indexOf(avant) + 1 : 0, 0, c);
  });
  return res;
}
const ordrePerso = (liste) => liste.some((c, i) => i > 0 && c.debut < liste[i - 1].debut);

const typeRaccord = (trans, a, b) => trans.raccords?.[cleRaccord(a, b)] || trans.type;
const avecTransitions = (liste, trans) => liste.map((c, i) => ({ ...c, transition: liste[i + 1] ? typeRaccord(trans, c, liste[i + 1]) : 'aucune' }));
// Durée du film : chaque transition fait se chevaucher deux clips.
function dureeFilm(liste, trans) { return chronologie(liste, trans).total * 1000; }

// Choix d'une transition (feuille) ; renvoie le type, 'defaut' ou null si annulé.
function choisirTransition(titre, actuel, defaut) {
  return new Promise((ok) => {
    boite(`<h2>${esc(titre)}</h2>
      ${defaut ? `<button class="ligne-menu" data-t="defaut">${I.remettre} Comme les autres <small>(${NOMS_TRANSITIONS[defaut]})</small></button>` : ''}
      <div class="grille-transitions">${Object.entries(NOMS_TRANSITIONS).filter(([k]) => defaut ? k !== 'hasard' : true).map(([k, n]) =>
        `<button class="vignette-transition ${k === actuel ? 'actif' : ''}" data-t="${k}"><i class="tr-${k}"></i>${n}</button>`).join('')}</div>`,
    (f, fe) => {
      f.addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) { fe(); ok(b.dataset.t); } });
      f.addEventListener('click', (e) => { if (e.target === f) ok(null); });
    });
  });
}

// ---------- frise du film (partagée par l'éditeur et « Créer le film ») ----------
// Chaque clip commence au temps « debut » du film ; T = chevauchement avec le suivant (transition).
function chronologie(liste, trans) {
  const morceaux = []; let s = 0;
  liste.forEach((c, i) => {
    const D = dureeEff(c) / 1000, z = liste[i + 1];
    const type = z ? typeRaccord(trans, c, z) : null;
    const T = z && type !== 'aucune' ? Math.min(trans.duree, D / 3, dureeEff(z) / 3000) : 0;
    morceaux.push({ c, i, debut: s, duree: D, T, type });
    s += D - T;
  });
  const der = morceaux[morceaux.length - 1];
  return { morceaux, total: der ? der.debut + der.duree : 0 };
}

// Passages de musique tels qu'ils seront joués (secondes du film ; depuis = position dans la chanson).
// fin null = jusqu'à la fin du film ; suite = la chanson reprend là où le passage d'avant l'a laissée.
const passageDefaut = (total) => ({ debut: 0, fin: null, depuis: 0, fondEntree: 0.4, fondSortie: Math.min(2.5, total / 3) });
function passagesEffectifs(mixage, total) {
  const src = mixage.passages ?? [passageDefaut(total)];
  const res = []; let finChanson = 0;
  src.map((x, k) => ({ ...x, k })).sort((a, b) => a.debut - b.debut).forEach(x => {
    const debut = Math.max(0, Math.min(x.debut, total)), fin = x.fin == null ? total : Math.min(x.fin, total);
    if (fin - debut < 0.2) return;
    const depuis = x.suite ? finChanson : Math.max(0, x.depuis || 0);
    let fe = Math.max(0, x.fondEntree || 0), fs = Math.max(0, x.fondSortie || 0);
    if (fe + fs > fin - debut) { const r = (fin - debut) / (fe + fs); fe *= r; fs *= r; }
    res.push({ k: x.k, debut, fin, depuis, fondEntree: fe, fondSortie: fs, suite: !!x.suite, volume: x.volume ?? 1 });
    finChanson = depuis + (fin - debut);
  });
  return res;
}
// Musique du film montée / baissée pendant certains clips (c.musiqueIci) ; limites au milieu des transitions.
function zonesMusique(chrono) {
  const M = chrono.morceaux;
  return M.map((m, i) => ({ debut: m.debut + (i ? M[i - 1].T / 2 : 0), fin: m.debut + m.duree - m.T / 2, v: m.c.musiqueIci ?? 1 }))
    .filter(z => Math.abs(z.v - 1) > 0.001);
}
const facteurMusique = (zones, t) => zones.find(z => t >= z.debut && t < z.fin)?.v ?? 1;
// Passages du film vus depuis la fenêtre [a, b] (temps du film) : remis à partir de 0 et coupés aux bords.
function passagesFenetre(ps, a, b, fonduBord = 0) {
  return ps.filter(x => x.fin > a + 0.05 && x.debut < b - 0.05).map(x => {
    const d = Math.max(x.debut, a), f = Math.min(x.fin, b);
    return { ...x, debut: d - a, fin: f - a, depuis: x.depuis + (d - x.debut),
      fondEntree: x.debut >= a ? x.fondEntree : fonduBord, fondSortie: x.fin <= b ? x.fondSortie : fonduBord };
  });
}
const gainPassage = (x, t) => Math.max(0, Math.min(1, x.fondEntree > 0.01 ? (t - x.debut) / x.fondEntree : 1, x.fondSortie > 0.01 ? (x.fin - t) / x.fondSortie : 1));
const AU_HASARD = ['fondu', 'noir', 'glisser', 'balayage', 'cercle', 'zoom'];
function effetVisible(type, a, b) { // même tirage que le moteur de montage
  if (type !== 'hasard') return type || 'aucune';
  let h = 0; for (const ch of `${a.id}>${b.id}`) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return AU_HASARD[Math.abs(h) % AU_HASARD.length];
}
const tempsTxt = (s) => { s = Math.max(0, s); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')},${Math.floor((s * 10) % 10)}`; };

// Liste que l'on réordonne au doigt par une poignée.
// Appui long puis glisser : réordonne des éléments (grille de vidéos). Un glissement rapide reste un défilement normal.
function triAuDoigt(conteneur, sel, surFin) {
  let el = null, empecheClic = false;
  conteneur.addEventListener('touchmove', (e) => { if (el) e.preventDefault(); }, { passive: false });
  conteneur.addEventListener('contextmenu', (e) => { if (e.target.closest(sel)) e.preventDefault(); });
  conteneur.addEventListener('click', (e) => { if (empecheClic) { e.stopPropagation(); e.preventDefault(); empecheClic = false; } }, true);
  conteneur.addEventListener('pointerdown', (e) => {
    const cible = e.target.closest(sel); if (!cible || e.button > 0) return;
    const x0 = e.clientX, y0 = e.clientY; let dx = 0, dy = 0, lx = x0, ly = y0;
    let attente = setTimeout(() => {
      attente = null; el = cible; empecheClic = true;
      el.classList.add('souleve'); navigator.vibrate?.(12);
      raf = requestAnimationFrame(defiler);
    }, e.pointerType === 'mouse' ? 200 : 320);
    let raf = 0;
    const poser = () => { el.style.transform = `translate(${dx}px, ${dy}px) scale(1.07)`; };
    const defiler = () => { // doigt près du haut ou du bas de l'écran : la page défile toute seule
      if (!el) return;
      const v = ly < 90 ? -12 : ly > innerHeight - 120 ? 12 : 0;
      if (v) { const avant = scrollY; scrollBy(0, v); if (scrollY !== avant) { dy += scrollY - avant; poser(); viser(); } }
      raf = requestAnimationFrame(defiler);
    };
    const bouge = (ev) => {
      if (attente) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 9) fini(); return; } // c'est un défilement
      if (!el) return;
      dx += ev.clientX - lx; dy += ev.clientY - ly; lx = ev.clientX; ly = ev.clientY; poser();
      viser();
    };
    const viser = () => {
      el.style.pointerEvents = 'none';
      const sous = document.elementFromPoint(lx, ly)?.closest(sel);
      el.style.pointerEvents = '';
      if (!sous || sous === el || !conteneur.contains(sous)) return;
      const r = sous.getBoundingClientRect(), apres = lx > r.left + r.width / 2;
      const avant = el.getBoundingClientRect();
      sous.parentNode.insertBefore(el, apres ? sous.nextSibling : sous);
      const maintenant = el.getBoundingClientRect();
      dx -= maintenant.left - avant.left; dy -= maintenant.top - avant.top; poser();
    };
    const fini = () => {
      clearTimeout(attente); attente = null; cancelAnimationFrame(raf);
      removeEventListener('pointermove', bouge); removeEventListener('pointerup', fini); removeEventListener('pointercancel', fini);
      if (!el) return;
      el.classList.remove('souleve'); el.style.transform = '';
      el = null;
      surFin([...conteneur.querySelectorAll(sel)].map(x => x.dataset.id));
    };
    addEventListener('pointermove', bouge); addEventListener('pointerup', fini); addEventListener('pointercancel', fini);
  });
}

function rendreTriable(liste, selLigne, selPoignee, surFin) {
  liste.addEventListener('pointerdown', (e) => {
    const poi = e.target.closest(selPoignee); if (!poi) return;
    const el = poi.closest(selLigne); e.preventDefault();
    el.classList.add('glisse');
    let dernierY = e.clientY, decal = 0;
    const bouge = (ev) => {
      decal += ev.clientY - dernierY; dernierY = ev.clientY;
      el.style.transform = `translateY(${decal}px)`;
      const autres = [...liste.querySelectorAll(selLigne)].filter(x => x !== el);
      const r = el.getBoundingClientRect(), milieu = r.top + r.height / 2;
      const apres = autres.find(x => { const q = x.getBoundingClientRect(); return milieu < q.top + q.height / 2; }) || null;
      if (apres !== el.nextElementSibling) {
        const avant = el.getBoundingClientRect().top;
        liste.insertBefore(el, apres);
        decal -= el.getBoundingClientRect().top - avant;
        el.style.transform = `translateY(${decal}px)`;
      }
    };
    const fin = () => {
      removeEventListener('pointermove', bouge); removeEventListener('pointerup', fin); removeEventListener('pointercancel', fin);
      el.classList.remove('glisse'); el.style.transform = '';
      surFin([...liste.querySelectorAll(selLigne)].map(x => x.dataset.id));
    };
    addEventListener('pointermove', bouge); addEventListener('pointerup', fin); addEventListener('pointercancel', fin);
  });
}

// Images d'un clip pour la pellicule de coupe (gardées en mémoire le temps de l'écran).
async function imagesClip(c, url, n = 8) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  await new Promise(r => { v.onloadeddata = r; v.onerror = r; setTimeout(r, 3000); });
  const D = (c.dureeMs || 1000) / 1000, res = [];
  const cv = document.createElement('canvas');
  for (let k = 0; k < n; k++) {
    await new Promise(r => { v.onseeked = r; v.currentTime = Math.min(D - 0.05, (k + 0.5) / n * D); setTimeout(r, 1500); });
    try {
      const ratio = v.videoWidth / v.videoHeight || 0.75;
      cv.height = 72; cv.width = Math.round(72 * ratio);
      cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
      res.push(cv.toDataURL('image/jpeg', 0.6));
    } catch (_) { res.push(c.miniature || ''); }
  }
  v.removeAttribute('src'); v.load();
  return res;
}

// Forme d'onde de la musique (un pic toutes les 0,05 s).
async function ondeMusique(blob) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  try {
    const buf = await ac.decodeAudioData(await blob.arrayBuffer());
    const d = buf.getChannelData(0), pas = Math.round(buf.sampleRate * 0.05), pics = new Float32Array(Math.ceil(d.length / pas));
    for (let k = 0; k < pics.length; k++) { let m = 0; for (let j = k * pas, e = Math.min(d.length, j + pas); j < e; j += 8) m = Math.max(m, Math.abs(d[j])); pics[k] = m; }
    return { pics, duree: buf.duration };
  } finally { ac.close?.(); }
}

// ---------- éditeur de montage : aperçu en haut, frise des clips et de la musique, réglages en bas ----------
// seul = id d'un clip : on retouche cette vidéo toute seule (coupes et son partagés avec le film, musique à part).
async function ecranMontage(id, seul = null, depuisFilm = false) {
  const p = await local.projets.lire(id);
  if (!p) return aller('/', true);
  // dernier montage des autres avant d'ouvrir (au plus 2,5 s ; trop tard, il n'est plus appliqué pendant qu'on monte)
  if (p.distant && nuage.actif() && navigator.onLine) {
    let encore = true;
    await Promise.race([nuage.recevoirMontage(p, () => encore).catch(e => console.warn(e)), new Promise(r => setTimeout(r, 2500))]);
    encore = false;
  }
  const r = await reglagesMontage(id);
  let clips = ordonner((await local.clips.duProjet(id)).filter(c => !c.retire && (!seul || c.id === seul)), r.ordre);
  if (!clips.length) return aller('/p/' + id, true);
  const trans = r.trans;
  // Vidéo seule : on passe à la vidéo d'avant / d'après en glissant l'aperçu (toutes les vidéos du projet,
  // dans l'ordre du film, y compris celles mises de côté pour pouvoir les remettre).
  const voisins = seul ? ordonner((await local.clips.duProjet(id)).filter(c => !c.retire), r.ordre) : [];
  const rang = voisins.findIndex(c => c.id === seul);
  const passerA = (k) => {
    const c = voisins[rang + k]; if (!c) return false;
    aller(`/p/${id}/video/${c.id}${depuisFilm ? '/film' : ''}`, true); // remplace : « Retour » ramène au projet
    return true;
  };
  // Ouverte depuis le film : on voit et on entend la musique du film à ce moment-là.
  let filmListe = null;
  if (seul && depuisFilm) {
    const f = ordonner((await local.clips.duProjet(id)).filter(c => !c.retire && !c.horsFilm), r.ordre).map(c => c.id === seul ? clips[0] : c);
    if (f.includes(clips[0])) filmListe = f;
  }
  const dansFilm = !!filmListe;
  const cleM = seul && !dansFilm ? `${id}:${seul}` : id;
  const etat = { musique: await nuage.musiquePrete(cleM, await local.reglages.lire('musique:' + cleM, null)), mixage: { ...mixageDefaut, ...(await local.reglages.lire('mixage:' + cleM, {})) } };
  const E = { t: 0, lecture: false, sel: null, pps: 40, chrono: null, urls: new Map(), images: new Map(), onde: null };
  const film = () => seul ? clips : clips.filter(c => !c.horsFilm);
  const garderTrans = () => local.reglages.ecrire('transitions:' + id, trans);
  const garderOrdre = () => local.reglages.ecrire('ordre:' + id, clips.map(c => c.id));
  const garderMixage = () => local.reglages.ecrire('mixage:' + cleM, etat.mixage);
  const cd = (c) => (c.coupeDebut || 0) / 1000;
  // Vidéo seule : la frise couvre toute la vidéo d'origine ; le film commence à la poignée gauche.
  const decal = () => seul ? cd(clips[0]) / vit(clips[0]) : 0;
  const etendue = () => seul ? clips[0].dureeMs / 1000 / vit(clips[0]) : E.chrono.total;
  const borne = (t) => Math.max(-decal(), Math.min(etendue() - decal(), t));
  const chronoFilm = () => dansFilm ? chronologie(filmListe, trans) : E.chrono;
  const ofs = () => dansFilm ? chronoFilm().morceaux.find(m => m.c === clips[0]).debut : 0; // début du clip dans le film
  const facteurIci = (tf) => seul && !dansFilm ? 1 : facteurMusique(zonesMusique(chronoFilm()), tf);

  document.body.classList.add('editeur');
  app.innerHTML = `<div class="ed">
    <header class="barre ed-barre"><a class="icone" href="#/p/${id}${dansFilm ? '/montage' : ''}" aria-label="Retour">${I.retour}</a>
      <div class="titre">${seul ? `Vidéo de ${esc(clips[0].auteur)}` : 'Montage'}<small id="ed-resume"></small></div>
      <button class="bouton petit" id="creer">${seul ? `${I.partager} Exporter` : `${I.film} Film`}</button></header>
    <div class="ed-apercu" id="ed-apercu">
      <video class="ed-v" id="va" playsinline preload="auto"></video><video class="ed-v" id="vb" playsinline preload="auto"></video>
      <div class="ed-voile" id="ed-voile"></div>
      <div class="ed-qui" id="ed-qui"></div>
      <div class="ed-vide" id="ed-vide" hidden>Aucun clip dans le film</div>
      ${voisins.length > 1 ? `<span class="ed-position">${rang + 1} / ${voisins.length}</span>
        <button class="ed-voisin g" id="ed-prec" aria-label="Vidéo d'avant" ${rang > 0 ? '' : 'hidden'}>${I.retour}</button>
        <button class="ed-voisin d" id="ed-suiv" aria-label="Vidéo d'après" ${rang < voisins.length - 1 ? '' : 'hidden'}>${I.avant}</button>` : ''}
    </div>
    <div class="ed-commandes">
      <span class="ed-temps"><b id="ed-t">0:00,0</b> / <span id="ed-total"></span></span>
      <button class="ed-play" id="ed-play" aria-label="Lecture">${I.lecture}</button>
      <span class="ed-zoom"><small>frise</small><button class="icone petit" id="zm" aria-label="Rétrécir la frise">−</button><button class="icone petit" id="zp" aria-label="Agrandir la frise">${I.plus}</button></span>
    </div>
    <div class="ed-frise-cadre">
      <div class="ed-frise" id="frise"><div class="ed-contenu" id="contenu">
        <div class="ed-regle" id="regle"></div>
        <div class="ed-piste" id="piste-clips"></div>
        <div class="ed-piste ed-piste-musique" id="piste-musique"></div>
      </div></div>
      <div class="ed-tete" aria-hidden="true"></div>
    </div>
    <button class="ed-languette" id="ed-languette" aria-label="Agrandir ou réduire les réglages"><i></i></button>
    <div class="ed-panneau" id="panneau"></div>
  </div>`;

  const frise = $('#frise'), va = $('#va'), vb = $('#vb'), voile = $('#ed-voile');
  const actif = { el: va, autre: vb, i: -1 };
  const audio = new Audio();
  let urlMusique = null;
  const chargerMusique = async () => {
    if (urlMusique) URL.revokeObjectURL(urlMusique);
    urlMusique = etat.musique ? URL.createObjectURL(etat.musique.blob) : null;
    audio.src = urlMusique || '';
    E.onde = null;
    if (etat.musique) ondeMusique(etat.musique.blob).then(o => { E.onde = o; dessinerMusique(); }).catch(() => {});
  };
  let raf = 0;
  nettoyer = () => {
    E.lecture = false; cancelAnimationFrame(raf);
    va.pause(); vb.pause(); audio.pause();
    E.urls.forEach(u => URL.revokeObjectURL(u)); if (urlMusique) URL.revokeObjectURL(urlMusique);
    try { ctxAudio?.close(); } catch (_) {}
    document.body.classList.remove('editeur');
  };

  const urlDe = async (c) => {
    if (!E.urls.has(c.id)) E.urls.set(c.id, URL.createObjectURL(blobLecture(c, c.blob || await nuage.telecharger(c))));
    return E.urls.get(c.id);
  };
  const charger = async (el, c) => {
    if (el.dataset.id === c.id) return;
    el.dataset.id = c.id; el.src = await urlDe(c);
    await new Promise(ok => { el.onloadeddata = ok; el.onerror = ok; setTimeout(ok, 2500); });
  };
  const morceauA = (t) => { const M = E.chrono.morceaux; for (let i = M.length - 1; i >= 0; i--) if (t >= M[i].debut - 1e-6) return i; return 0; };

  // --- son pendant l'aperçu ---
  const effaceVideo = (t) => {
    if (etat.mixage.mode !== 'remplacer' || !etat.musique) return 1;
    const tf = t + ofs();
    const s = passagesEffectifs(etat.mixage, chronoFilm().total).reduce((s, x) => s + (tf > x.debut && tf < x.fin ? gainPassage(x, tf) : 0), 0);
    return 1 - Math.min(1, s) * Math.min(1, facteurIci(tf));
  };
  // Un navigateur ne joue pas une vidéo au-delà de 100 % : on passe par un gain Web Audio dès que c'est possible.
  let ctxAudio = null; const gains = new Map();
  const activerGains = async () => {
    try {
      ctxAudio = ctxAudio || new (window.AudioContext || window.webkitAudioContext)();
      if (ctxAudio.state !== 'running') await ctxAudio.resume();
      if (ctxAudio.state !== 'running') return; // pas encore permis : on reste à 100 % maximum
      for (const el of [va, vb, audio]) if (!gains.has(el)) {
        const g = ctxAudio.createGain(); ctxAudio.createMediaElementSource(el).connect(g).connect(ctxAudio.destination); gains.set(el, g);
      }
    } catch (e) { console.warn('son', e); }
  };
  const volumeDe = (el, v) => {
    v = Math.max(0, v);
    const g = gains.get(el);
    if (g) { el.volume = 1; g.gain.value = v; } else el.volume = Math.min(1, v);
  };
  const cadrer = (el, c) => {
    const k = c?.cadre, z = k && k.z > 1.01 ? k.z : 1, r = angle(c);
    if (z === 1 && !r) { el.style.scale = ''; el.style.translate = ''; el.style.rotate = ''; return; }
    const { s, RW, RH } = tailleTournee(el, r, apercu.clientWidth, apercu.clientHeight);
    const cu = 0.5 + (k?.x || 0) * (1 - 1 / z) / 2, cv = 0.5 + (k?.y || 0) * (1 - 1 / z) / 2;
    el.style.rotate = r ? `${r}deg` : '';
    el.style.scale = String(z * s);
    el.style.translate = z === 1 ? '' : `${(-(cu - 0.5) * RW * z).toFixed(1)}px ${(-(cv - 0.5) * RH * z).toFixed(1)}px`;
  };
  const reglerSon = (el, c, t) => {
    cadrer(el, c); reglerSon0(el, c, t);
    if (el.playbackRate !== vit(c)) el.playbackRate = vit(c);
  };
  const reglerSon0 = (el, c, t) => { const vol = c.volume ?? 1; el.muted = vol === 0; volumeDe(el, vol * effaceVideo(t)); };
  const synchroMusique = () => {
    if (!etat.musique || !E.lecture) { if (!audio.paused) audio.pause(); return; }
    const tf = E.t + ofs();
    const x = passagesEffectifs(etat.mixage, chronoFilm().total).find(x => tf >= x.debut && tf < x.fin);
    if (!x) { if (!audio.paused) audio.pause(); return; }
    let voulu = x.depuis + (tf - x.debut);
    if (audio.duration > 0 && isFinite(audio.duration)) voulu %= audio.duration;
    if (Math.abs(audio.currentTime - voulu) > 0.3) audio.currentTime = voulu;
    volumeDe(audio, etat.mixage.volume * (x.volume ?? 1) * gainPassage(x, tf) * facteurIci(tf));
    if (audio.paused) audio.play().catch(() => {});
  };

  const montrerQui = () => {
    const m = E.chrono.morceaux[actif.i];
    $('#ed-qui').innerHTML = m ? `<span class="ed-num-clip">${m.i + 1}</span>${avatar(m.c.auteur, 'mini')} ${esc(m.c.auteur)} · ${heureTxt(m.c.debut)}` : '';
  };
  const afficherTemps = () => {
    const hors = seul && E.chrono && (E.t < -0.01 || E.t > E.chrono.total + 0.01);
    $('#ed-t').textContent = hors ? (E.t < 0 ? 'avant le début' : 'après la fin') : tempsTxt(Math.max(0, E.t));
    $('#ed-apercu').classList.toggle('hors', !!hors);
  };
  const nettoyerStyle = (el) => { el.style.transition = ''; el.style.opacity = ''; el.style.transform = ''; el.style.clipPath = ''; };

  // Image du film au temps t (à l'arrêt).
  let jeton = 0;
  const apercu = $('#ed-apercu');
  // Zoom dans l'image du clip affiché : pincer l'aperçu pour zoomer, glisser pour choisir où regarder.
  const doigts = new Map(); let geste = null;
  const clipAffiche = () => E.chrono?.morceaux[actif.i]?.c;
  const majCadre = () => {
    const c = clipAffiche(); if (!c) return;
    cadrer(actif.el, c);
    const z = c.cadre?.z || 1;
    apercu.dataset.zoom = z > 1.01 ? `${z.toFixed(1).replace('.', ',')}×` : '';
    if ($('#pc-zoom') && E.sel?.id === c.id) { $('#pc-zoom').value = z; $('#pc-zoom-v').textContent = `${z.toFixed(1).replace('.', ',')}×`; }
  };
  const debutGeste = () => {
    const c = clipAffiche(); if (!c) return;
    const pts = [...doigts.values()], k = c.cadre || { z: 1, x: 0, y: 0 };
    geste = { c, k0: { ...k }, pts0: pts.map(p => ({ ...p })), d0: pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0 };
  };
  // glisser à un doigt sur une image pas zoomée = changer de vidéo (vidéo seule)
  let balaye = null;
  const glisseVideos = (dx, suivre = true) => { for (const v of [va, vb]) { v.style.transition = dx && suivre ? 'none' : ''; v.style.translate = dx ? `${dx}px 0` : ''; } };
  apercu.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.ed-voisin')) return;
    doigts.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { apercu.setPointerCapture(e.pointerId); } catch (_) {} debutGeste();
    const z = clipAffiche()?.cadre?.z || 1;
    balaye = seul && voisins.length > 1 && doigts.size === 1 && z <= 1.01 ? { x: e.clientX, y: e.clientY, t: performance.now(), ok: true } : null;
    if (doigts.size > 1 && balaye) { balaye = null; glisseVideos(0); }
  });
  apercu.addEventListener('pointermove', (e) => {
    if (!doigts.has(e.pointerId) || !geste) return;
    doigts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (balaye && doigts.size === 1) {
      const dx = e.clientX - balaye.x, dy = e.clientY - balaye.y;
      if (Math.abs(dy) > 40 && Math.abs(dy) > Math.abs(dx)) { balaye = null; glisseVideos(0); }
      else { const bout = (dx > 0 && rang <= 0) || (dx < 0 && rang >= voisins.length - 1); glisseVideos(bout ? dx * 0.15 : dx * 0.5); }
    }
    const pts = [...doigts.values()], { c, k0, pts0 } = geste;
    const el = actif.el, W = apercu.clientWidth, H = apercu.clientHeight, vw = el.videoWidth || W, vh = el.videoHeight || H;
    const f = Math.min(W / vw, H / vh), dw = vw * f, dh = vh * f;
    let z = k0.z;
    if (pts.length > 1 && geste.d0 > 10) z = Math.max(1, Math.min(4, k0.z * Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) / geste.d0));
    if (pts.length === 1 && z <= 1.01) return; // à 1× il n'y a rien à cadrer
    const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length - pts0.slice(0, pts.length).reduce((s, p) => s + p.x, 0) / Math.min(pts.length, pts0.length);
    const my = pts.reduce((s, p) => s + p.y, 0) / pts.length - pts0.slice(0, pts.length).reduce((s, p) => s + p.y, 0) / Math.min(pts.length, pts0.length);
    const cadre = (x, ecart, taille) => z > 1.01 ? Math.max(-1, Math.min(1, x - 2 * ecart / ((z - 1) * taille))) : 0;
    c.cadre = { z, x: cadre(k0.x || 0, mx, dw), y: cadre(k0.y || 0, my, dh) };
    geste.bouge = true; majCadre();
  });
  const finGeste = async (e) => {
    doigts.delete(e.pointerId);
    if (balaye && !doigts.size) {
      const b = balaye; balaye = null;
      const dx = e.clientX - b.x, dy = e.clientY - b.y, vite = performance.now() - b.t < 350;
      if (e.type === 'pointerup' && Math.abs(dx) > Math.abs(dy) * 1.5 && (Math.abs(dx) > apercu.clientWidth * 0.22 || (vite && Math.abs(dx) > 40))) {
        if (passerA(dx < 0 ? 1 : -1)) return;
      }
      glisseVideos(0);
    }
    const g = geste; geste = null;
    if (doigts.size) debutGeste(); // un doigt reste posé : on continue avec lui
    if (g?.bouge && !doigts.size) { if ((g.c.cadre?.z || 1) <= 1.01) g.c.cadre = null; await local.clips.ecrire(g.c); majCadre(); }
  };
  apercu.addEventListener('pointerup', finGeste);
  apercu.addEventListener('pointercancel', finGeste);
  apercu.classList.toggle('de-cote', !!(seul && clips[0].horsFilm));
  $('#ed-prec') && ($('#ed-prec').onclick = () => passerA(-1));
  $('#ed-suiv') && ($('#ed-suiv').onclick = () => passerA(1));
  // à l'ordinateur : la molette zoome
  apercu.addEventListener('wheel', async (e) => {
    const c = clipAffiche(); if (!c) return;
    e.preventDefault();
    const k = c.cadre || { z: 1, x: 0, y: 0 };
    const z = Math.max(1, Math.min(4, k.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    c.cadre = z > 1.01 ? { ...k, z } : null; majCadre();
    clearTimeout(apercu._t); apercu._t = setTimeout(() => local.clips.ecrire(c), 300);
  }, { passive: false });
  const montrer = async (t) => {
    const j = ++jeton, M = E.chrono.morceaux;
    if (!M.length) return;
    const i = morceauA(t), m = M[i];
    await charger(actif.el, m.c); if (j !== jeton) return;
    actif.i = i;
    actif.el.currentTime = Math.max(0, Math.min(cd(m.c) + (t - m.debut) * vit(m.c), m.c.dureeMs / 1000 - 0.05));
    nettoyerStyle(actif.el); nettoyerStyle(actif.autre);
    actif.el.classList.add('vu'); actif.autre.classList.remove('vu'); voile.style.opacity = '0';
    reglerSon(actif.el, m.c, t); montrerQui();
  };
  // Image d'un clip à un instant précis de la vidéo d'origine (pendant qu'on coupe).
  const montrerClip = async (c, sec) => {
    pause();
    const j = ++jeton;
    await charger(actif.el, c); if (j !== jeton) return;
    actif.el.currentTime = Math.max(0, Math.min(sec, c.dureeMs / 1000 - 0.05));
    nettoyerStyle(actif.el); cadrer(actif.el, c); actif.el.classList.add('vu'); actif.autre.classList.remove('vu');
  };

  // --- lecture du film, avec les transitions ---
  const transitionVisuelle = (ancien, nouveau, type, T) => {
    const ms = Math.round(T * 1000);
    nettoyerStyle(nouveau); nouveau.style.zIndex = '2'; ancien.style.zIndex = '1';
    if (type === 'aucune' || ms < 30) { nouveau.classList.add('vu'); ancien.classList.remove('vu'); return; }
    if (type === 'noir' || type === 'blanc') {
      voile.style.background = type === 'noir' ? '#000' : '#fff';
      voile.style.transition = `opacity ${ms / 2}ms`; voile.style.opacity = '1';
      setTimeout(() => { nouveau.classList.add('vu'); ancien.classList.remove('vu'); voile.style.opacity = '0'; }, ms / 2);
      return;
    }
    const depart = { glisser: { transform: 'translateX(100%)' }, balayage: { clipPath: 'inset(0 0 0 100%)' }, cercle: { clipPath: 'circle(0% at 50% 50%)' }, zoom: { transform: 'scale(.3)', opacity: '0' } }[type] || { opacity: '0' };
    const arrivee = { glisser: { transform: 'translateX(0)' }, balayage: { clipPath: 'inset(0 0 0 0)' }, cercle: { clipPath: 'circle(75% at 50% 50%)' }, zoom: { transform: 'scale(1)', opacity: '1' } }[type] || { opacity: '1' };
    Object.assign(nouveau.style, depart); nouveau.classList.add('vu');
    void nouveau.offsetWidth;
    nouveau.style.transition = `opacity ${ms}ms ease, transform ${ms}ms ease, clip-path ${ms}ms ease`;
    Object.assign(nouveau.style, arrivee);
    setTimeout(() => { ancien.classList.remove('vu'); nettoyerStyle(nouveau); }, ms + 30);
  };
  const prechargerSuivant = () => {
    const n = E.chrono.morceaux[actif.i + 1];
    if (n) charger(actif.autre, n.c).then(() => { if (actif.autre.dataset.id === n.c.id && actif.autre.paused) actif.autre.currentTime = cd(n.c); });
  };
  let bascule = false;
  const basculer = async () => {
    if (bascule) return; bascule = true;
    const M = E.chrono.morceaux, m = M[actif.i], n = M[actif.i + 1];
    const ancien = actif.el, nouveau = actif.autre;
    await charger(nouveau, n.c);
    if (Math.abs(nouveau.currentTime - cd(n.c)) > 0.06) nouveau.currentTime = cd(n.c); // déjà prêt si préchargé
    reglerSon(nouveau, n.c, n.debut);
    if (E.lecture) nouveau.play().catch(() => {});
    transitionVisuelle(ancien, nouveau, effetVisible(m.type, m.c, n.c), m.T);
    actif.el = nouveau; actif.autre = ancien; actif.i += 1;
    montrerQui();
    setTimeout(() => { if (actif.autre === ancien) { ancien.pause(); prechargerSuivant(); } }, Math.min(m.T * 1000 + 30, Math.max(0, n.duree * 1000 - 400)));
    bascule = false;
  };
  const boucle = () => {
    if (!E.lecture) return;
    const M = E.chrono.morceaux, m = M[actif.i];
    if (m && !bascule) {
      E.t = m.debut + (actif.el.currentTime - cd(m.c)) / vit(m.c);
      const n = M[actif.i + 1];
      if (n && (E.t >= n.debut || actif.el.ended)) basculer();
      else if (!n && (E.t >= E.chrono.total - 0.03 || actif.el.ended)) { E.t = E.chrono.total; pause(); }
      reglerSon(actif.el, m.c, E.t);
    }
    afficherTemps();
    frise.scrollLeft = (E.t + decal()) * E.pps;
    synchroMusique();
    raf = requestAnimationFrame(boucle);
  };
  const jouer = async () => {
    if (!E.chrono.morceaux.length) return;
    if (E.t >= E.chrono.total - 0.1 || E.t < 0) E.t = 0;
    await activerGains();
    await montrer(E.t);
    E.lecture = true; $('#ed-play').innerHTML = I.pause; $('#ed-play').classList.add('en-lecture');
    actif.el.play().catch(() => {});
    prechargerSuivant();
    raf = requestAnimationFrame(boucle);
  };
  function pause() {
    if (!E.lecture) return;
    E.lecture = false; cancelAnimationFrame(raf);
    va.pause(); vb.pause(); audio.pause();
    $('#ed-play').innerHTML = I.lecture; $('#ed-play').classList.remove('en-lecture');
  }
  $('#ed-play').onclick = () => E.lecture ? pause() : jouer();

  // --- frise ---
  let attenteImage = 0;
  const allerA = (t, montrerImage = true) => {
    E.t = borne(t);
    frise.scrollLeft = (E.t + decal()) * E.pps; afficherTemps();
    if (montrerImage) montrer(E.t);
  };
  frise.addEventListener('pointerdown', () => pause());
  frise.addEventListener('wheel', () => pause(), { passive: true });
  frise.addEventListener('scroll', () => {
    if (E.lecture) return; // c'est la lecture qui fait défiler
    E.t = borne(frise.scrollLeft / E.pps - decal()); afficherTemps();
    cancelAnimationFrame(attenteImage); attenteImage = requestAnimationFrame(() => montrer(E.t));
  });

  const dessinerMusique = () => {
    const piste = $('#piste-musique'), pad = frise.clientWidth / 2, total = E.chrono.total;
    if (!etat.musique) {
      piste.innerHTML = `<button class="ed-ajout-musique" style="left:${pad + decal() * E.pps}px;width:${Math.max(120, total * E.pps)}px">${I.musique} Ajouter une musique</button>`;
    } else {
      const tous = passagesEffectifs(etat.mixage, chronoFilm().total);
      const ps = dansFilm ? passagesFenetre(tous, ofs(), ofs() + total) : tous;
      const ici = dansFilm ? (clips[0].musiqueIci ?? 1) : 1;
      piste.innerHTML = ps.map(x => `<button class="ed-passage ${E.sel?.type === 'passage' && E.sel.k === x.k ? 'choisi' : ''}" data-k="${x.k}"
          style="left:${pad + (x.debut + decal()) * E.pps}px;width:${(x.fin - x.debut) * E.pps}px">
          <canvas></canvas><i class="fe" style="width:${x.fondEntree * E.pps}px"></i><i class="fs" style="width:${x.fondSortie * E.pps}px"></i>
          <span>${x.suite ? I.remettre : I.musique}${esc(etat.musique.nom.replace(/\.[^.]+$/, ''))}${dansFilm ? ` · film${ici !== 1 ? ` · ${texteVolume(ici)}` : ''}` : ''}</span></button>`).join('') ||
        `<button class="ed-ajout-musique" style="left:${pad + decal() * E.pps}px;width:${Math.max(120, total * E.pps)}px">${I.plus} Remettre la musique</button>`;
      // forme d'onde de la partie de la chanson jouée
      $$('.ed-passage', piste).forEach(b => {
        const x = ps.find(y => y.k === Number(b.dataset.k)), cv = $('canvas', b);
        const w = Math.max(1, Math.round((x.fin - x.debut) * E.pps)), h = 30;
        cv.width = w; cv.height = h;
        if (!E.onde) return;
        const g = cv.getContext('2d'); g.fillStyle = 'rgba(255,255,255,.55)';
        for (let px = 0; px < w; px += 2) {
          let st = x.depuis + px / E.pps; if (E.onde.duree > 0) st %= E.onde.duree;
          const v = E.onde.pics[Math.floor(st / 0.05)] || 0, hh = Math.max(1, v * h);
          g.fillRect(px, (h - hh) / 2, 1.4, hh);
        }
      });
    }
    $$('.ed-passage', piste).forEach(b => b.onclick = () => choisir(dansFilm ? { type: 'musique' } : { type: 'passage', k: Number(b.dataset.k) }));
    $$('.ed-ajout-musique', piste).forEach(b => b.onclick = () => {
      if (dansFilm) return choisir({ type: 'musique' });
      if (etat.musique && etat.mixage.passages) { etat.mixage.passages = null; garderMixage(); dessinerMusique(); return; }
      choisir({ type: 'musique' });
      if (!etat.musique) setTimeout(() => $('#panneau .m-fichier')?.click(), 60);
    });
  };
  const dessinerFrise = () => {
    E.chrono = chronologie(film(), trans);
    const M = E.chrono.morceaux, total = E.chrono.total, pad = frise.clientWidth / 2;
    $('#contenu').style.width = `${pad * 2 + etendue() * E.pps}px`;
    $('#ed-total').textContent = tempsTxt(total);
    $('#ed-resume').textContent = `${pluriel(M.length, 'clip')} · ${dureeTxt(total * 1000)}`;
    $('#ed-vide').hidden = !!M.length;
    // règle : une graduation par seconde, un chiffre quand il y a la place
    const pasTxt = [1, 2, 5, 10, 15, 30, 60].find(x => x * E.pps >= 46) || 60;
    let regle = '';
    for (let s = 0; s <= etendue() + 0.001; s++) regle += `<i style="left:${pad + s * E.pps}px" class="${s % pasTxt ? '' : 'grand'}">${s % pasTxt ? '' : `<span>${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</span>`}</i>`;
    $('#regle').innerHTML = regle;
    if (seul) return dessinerBande(pad);
    $('#piste-clips').innerHTML = M.map(m => { const ch = E.sel?.type === 'clip' && E.sel.id === m.c.id; return `<button class="ed-clip ${ch ? 'choisi' : ''}" data-id="${m.c.id}"
        style="left:${pad + m.debut * E.pps}px;width:${m.duree * E.pps}px;z-index:${ch ? 45 : m.i + 1};${m.c.miniature ? `background-image:url(${m.c.miniature})` : ''}">
        <span class="ed-num">${m.i + 1}</span>${(m.c.volume ?? 1) === 0 ? `<span class="ed-muet">${I.sonCoupe}</span>` : ''}
        ${ch ? '<span class="ed-poignee g" data-p="g"></span><span class="ed-poignee d" data-p="d"></span>' : ''}</button>`; }).join('') +
      M.slice(0, -1).map(m => `<button class="ed-trans ${m.type === 'aucune' ? 'sans' : ''} ${trans.raccords[cleRaccord(m.c, M[m.i + 1].c)] ? 'perso' : ''}" data-i="${m.i}"
        style="left:${pad + (m.debut + m.duree - m.T / 2) * E.pps}px" aria-label="Transition">${I.transition}</button>`).join('');
    $$('.ed-clip').forEach(b => b.onclick = (e) => {
      if (e.target.closest('.ed-poignee')) return;
      // double-tap : la vidéo seule, avec la musique du film à ce moment-là
      const maintenant = performance.now();
      if (E.dernierTap?.id === b.dataset.id && maintenant - E.dernierTap.t < 380) { E.dernierTap = null; return aller(`/p/${id}/video/${b.dataset.id}/film`); }
      E.dernierTap = { id: b.dataset.id, t: maintenant };
      const m = M.find(x => x.c.id === b.dataset.id);
      choisir({ type: 'clip', id: m.c.id });
      allerA(m.debut + 0.02);
    });
    $$('.ed-trans').forEach(b => b.onclick = () => choisirRaccord(Number(b.dataset.i)));
    $$('.ed-clip').forEach(b => b.addEventListener('pointerdown', (e) => { if (!e.target.closest('.ed-poignee') && e.button === 0) deplacerClip(e, b); }));
    // poignées du clip choisi : glisser un bord change le début ou la fin, la vidéo entière reste gardée
    $$('.ed-clip .ed-poignee').forEach(h => h.addEventListener('pointerdown', (e) => {
      const b = h.closest('.ed-clip'), c = clips.find(x => x.id === b.dataset.id);
      const g0 = parseFloat(b.style.left), l0 = parseFloat(b.style.width), D = c.dureeMs;
      const ms0 = h.dataset.p === 'g' ? (c.coupeDebut || 0) : (c.coupeFin ?? D);
      glisserCoupe(e, c, h.dataset.p, () => {
        const dx = ((h.dataset.p === 'g' ? (c.coupeDebut || 0) : (c.coupeFin ?? D)) - ms0) / 1000 / vit(c) * E.pps;
        if (h.dataset.p === 'g') { b.style.left = `${g0 + dx}px`; b.style.width = `${l0 - dx}px`; }
        else b.style.width = `${l0 + dx}px`;
      }, true);
    }));
    finFrise(pad);
  };
  const finFrise = () => {
    dessinerMusique();
    E.t = borne(E.t);
    frise.scrollLeft = (E.t + decal()) * E.pps;
    afficherTemps();
  };

  // Appui long sur un clip de la frise, puis glisser : il change de place dans le film.
  let deplacement = null;
  frise.addEventListener('touchmove', (e) => { if (deplacement) e.preventDefault(); }, { passive: false });
  frise.addEventListener('contextmenu', (e) => { if (e.target.closest('.ed-clip')) e.preventDefault(); });
  const deplacerClip = (e, b) => {
    const x0 = e.clientX, y0 = e.clientY, s0 = frise.scrollLeft, pad = frise.clientWidth / 2;
    const c = clips.find(x => x.id === b.dataset.id);
    let x = x0, k = -1, raf2 = 0, marque = null;
    let attente = setTimeout(() => {
      attente = null; pause(); deplacement = c;
      b.classList.add('souleve'); navigator.vibrate?.(12);
      marque = document.createElement('i'); marque.className = 'ed-insertion'; $('#piste-clips').append(marque);
      defiler();
    }, e.pointerType === 'mouse' ? 200 : 320);
    const placer = () => {
      b.style.transform = `translate(${x - x0 + frise.scrollLeft - s0}px, -8px) scale(1.04)`;
      const r = $('#contenu').getBoundingClientRect(), t = (x - r.left - pad) / E.pps;
      const M = E.chrono.morceaux.filter(m => m.c.id !== c.id);
      k = M.filter(m => m.debut + m.duree / 2 < t).length;
      const bord = k === 0 ? 0 : M[k - 1].debut + M[k - 1].duree - (k < M.length ? 0 : 0);
      marque.style.left = `${pad + (k === 0 ? (M[0]?.debut ?? 0) : bord) * E.pps}px`;
    };
    const defiler = () => { // près d'un bord : la frise défile toute seule
      if (!deplacement) return;
      const r = frise.getBoundingClientRect(), v = x < r.left + 40 ? -9 : x > r.right - 40 ? 9 : 0;
      if (v) frise.scrollLeft += v;
      placer(); raf2 = requestAnimationFrame(defiler);
    };
    const bouge = (ev) => {
      if (attente) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 9) fini(); return; }
      x = ev.clientX;
      if (deplacement) placer();
    };
    const fini = async () => {
      clearTimeout(attente); attente = null; cancelAnimationFrame(raf2);
      removeEventListener('pointermove', bouge); removeEventListener('pointerup', fini); removeEventListener('pointercancel', fini);
      if (!deplacement) return;
      deplacement = null; marque?.remove(); b.classList.remove('souleve'); b.style.transform = '';
      const f = film().filter(y => y !== c), avant = film().indexOf(c);
      if (k < 0 || k === avant) return;
      f.splice(k, 0, c);
      clips = [...f, ...clips.filter(y => !f.includes(y))];
      await garderOrdre(); E.sel = { type: 'clip', id: c.id }; dessinerFrise(); dessinerPanneau();
      const m = E.chrono.morceaux.find(y => y.c.id === c.id); if (m) allerA(m.debut + 0.02);
      toast(`Clip déplacé en ${k + 1}${k ? 'e' : 'er'} position`);
    };
    addEventListener('pointermove', bouge); addEventListener('pointerup', fini); addEventListener('pointercancel', fini);
  };

  // Vidéo seule : toute la bande, la partie gardée encadrée, le reste grisé (mais jamais effacé).
  const dessinerBande = (pad) => {
    const c = clips[0], D = c.dureeMs / 1000 / vit(c), n = Math.max(6, Math.min(40, Math.round(D * E.pps / 46)));
    const images = E.images.get(c.id + ':bande');
    $('#piste-clips').innerHTML = `<div class="ed-bande" style="left:${pad}px;width:${D * E.pps}px">
        <div class="ed-bande-images">${(images || Array(n).fill(c.miniature)).map(x => `<i ${fondImage(x)}></i>`).join('')}</div>
        <i class="ed-bande-ombre g"></i><i class="ed-bande-ombre d"></i>
        <div class="ed-bande-cadre">${(c.volume ?? 1) === 0 ? `<span class="ed-muet">${I.sonCoupe}</span>` : ''}
          <span class="ed-poignee g" data-p="g"></span><span class="ed-poignee d" data-p="d"></span></div></div>`;
    peindreBande();
    if (!images || images.length !== n) urlDe(c).then(u => imagesClip(c, u, n)).then(x => {
      E.images.set(c.id + ':bande', x);
      const el = $('.ed-bande-images'); if (el && x.length === n) el.innerHTML = x.map(y => `<i ${fondImage(y)}></i>`).join('');
    }).catch(() => {});
    $$('.ed-bande .ed-poignee').forEach(h => h.addEventListener('pointerdown', (e) => glisserCoupe(e, c, h.dataset.p, peindreBande, false)));
    finFrise(pad);
  };
  const peindreBande = () => {
    const c = clips[0], D = c.dureeMs, a = (c.coupeDebut || 0) / 1000 / vit(c) * E.pps, b = (c.coupeFin ?? D) / 1000 / vit(c) * E.pps;
    const g = $('.ed-bande-ombre.g'), d = $('.ed-bande-ombre.d'), k = $('.ed-bande-cadre');
    if (!k) return;
    g.style.width = `${a}px`; d.style.left = `${b}px`; k.style.left = `${a}px`; k.style.width = `${b - a}px`;
    $('#ed-resume').textContent = `${dixiemes(dureeEff(c))} gardées sur ${dixiemes(D / vit(c))}${vit(c) !== 1 ? ` · ${texteVitesse(vit(c))}` : ''}`;
    $('#ed-total').textContent = tempsTxt(dureeEff(c) / 1000); // suit la poignée pendant qu'on la glisse
  };

  // Glisser une poignée : début (g) ou fin (d) du clip, au 1/20 s ; l'aperçu montre l'image sous la poignée.
  const glisserCoupe = (e, c, cote, maj, sauter) => {
    e.preventDefault(); e.stopPropagation(); pause();
    const D = c.dureeMs, x0 = e.clientX, ms0 = cote === 'g' ? (c.coupeDebut || 0) : (c.coupeFin ?? D);
    e.target.closest('.ed-poignee').classList.add('actif');
    const bouge = (ev) => {
      let ms = Math.round((ms0 + (ev.clientX - x0) / E.pps * 1000 * vit(c)) / 50) * 50;
      if (cote === 'g') { ms = Math.max(0, Math.min(ms, (c.coupeFin ?? D) - 300)); c.coupeDebut = ms > 50 ? ms : 0; }
      else { ms = Math.min(D, Math.max(ms, (c.coupeDebut || 0) + 300)); c.coupeFin = ms < D - 50 ? ms : null; }
      maj();
      montrerClip(c, (cote === 'g' ? (c.coupeDebut || 0) : (c.coupeFin ?? D)) / 1000 - (cote === 'd' ? 0.04 : 0));
    };
    const fin = async () => {
      removeEventListener('pointermove', bouge); removeEventListener('pointerup', fin); removeEventListener('pointercancel', fin);
      await local.clips.ecrire(c);
      if (seul) { // la bande ne bouge pas sous le doigt
        const x = frise.scrollLeft; E.t = x / E.pps - decal(); dessinerFrise(); frise.scrollLeft = x; dessinerPanneau();
        return;
      }
      dessinerFrise(); dessinerPanneau();
      const m = E.chrono.morceaux.find(x => x.c.id === c.id);
      if (m && sauter) allerA(cote === 'g' ? m.debut : m.debut + m.duree - 0.05, false);
    };
    addEventListener('pointermove', bouge); addEventListener('pointerup', fin); addEventListener('pointercancel', fin);
    bouge(e);
  };
  const choisirRaccord = async (i) => {
    const M = E.chrono.morceaux, a = M[i].c, z = M[i + 1].c, k = cleRaccord(a, z);
    const t = await choisirTransition(`Entre le clip ${i + 1} et le clip ${i + 2}`, trans.raccords[k] || null, trans.type);
    if (!t) return;
    if (t === 'defaut') delete trans.raccords[k]; else trans.raccords[k] = t;
    await garderTrans(); dessinerFrise(); dessinerPanneau();
    allerA(M[i + 1].debut - 0.8); jouer(); setTimeout(() => { if (E.t > M[i + 1].debut + 1.2) pause(); }, 2200);
  };
  $('#zp').onclick = () => { E.pps = Math.min(200, E.pps * 1.5); dessinerFrise(); };
  $('#zm').onclick = () => { E.pps = Math.max(8, E.pps / 1.5); dessinerFrise(); };
  const surResize = () => { if (E.vivant) { dessinerFrise(); majCadre(); } };
  addEventListener('resize', surResize);
  { const avant = nettoyer; nettoyer = () => { E.vivant = false; removeEventListener('resize', surResize); avant?.(); }; }
  E.vivant = true;

  // Panneau du bas : quand on le fait défiler, il monte et l'aperçu rétrécit (on le redescend en tirant
  // vers le bas tout en haut, ou en touchant la languette).
  const ed = $('.ed'), panneau = $('#panneau');
  const agrandir = (oui) => {
    if (ed.classList.contains('panneau-grand') === oui) return;
    ed.classList.toggle('panneau-grand', oui);
    setTimeout(() => { if (E.vivant) { dessinerFrise(); majCadre(); } }, 260); // après l'animation
  };
  panneau.addEventListener('scroll', () => { if (panneau.scrollTop > 30) agrandir(true); }, { passive: true });
  let tirage = null;
  panneau.addEventListener('touchstart', (e) => { tirage = panneau.scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
  panneau.addEventListener('touchmove', (e) => {
    if (tirage == null) return;
    const dy = e.touches[0].clientY - tirage;
    if (dy > 50 && panneau.scrollTop <= 0) { agrandir(false); tirage = null; }
    else if (dy < -30) { agrandir(true); tirage = null; } // panneau court qui ne défile pas : on peut quand même le monter
  }, { passive: true });
  panneau.addEventListener('wheel', (e) => { if (e.deltaY < 0 && panneau.scrollTop <= 0) agrandir(false); else if (e.deltaY > 0) agrandir(true); }, { passive: true });
  $('#ed-languette').onclick = () => agrandir(!ed.classList.contains('panneau-grand'));

  // --- panneau du bas ---
  function choisir(sel) { E.sel = sel; dessinerFrise(); dessinerPanneau(); }
  const fermerSel = () => choisir(null);

  const panneauGeneral = () => {
    if (seul) {
      $('#panneau').innerHTML = `<div class="ed-outils">
          <button data-o="couper">${I.ciseaux}<b>Couper & son</b><small>${dixiemes(dureeEff(clips[0]))}</small></button>
          <button data-o="musique">${I.musique}<b>${dansFilm ? 'Musique du film' : 'Musique'}</b><small>${etat.musique ? esc(etat.musique.nom) : 'Aucune'}</small></button>
        </div>
        <p class="aide petit">${dansFilm ? "Ouverte depuis le film : tu entends la musique du film à ce moment-là, et ce que tu changes ici change le film."
          : "Les coupes et le son de cette vidéo sont aussi ceux du film. La musique ajoutée ici ne sert qu'à cette vidéo."}</p>`;
      $$('[data-o]', $('#panneau')).forEach(b => b.onclick = () => b.dataset.o === 'couper' ? choisir({ type: 'clip', id: seul }) : choisir({ type: 'musique' }));
      return;
    }
    const hors = clips.filter(c => c.horsFilm).length;
    $('#panneau').innerHTML = `<div class="ed-outils">
        <button data-o="transitions">${I.transition}<b>Transitions</b><small>${NOMS_TRANSITIONS[trans.type]}${trans.type !== 'aucune' ? ` · ${String(trans.duree).replace('.', ',')} s` : ''}</small></button>
        <button data-o="musique">${I.musique}<b>Musique</b><small>${etat.musique ? esc(etat.musique.nom) : 'Aucune'}</small></button>
        <button data-o="ordre">${I.poignee}<b>Ordre</b><small>${ordrePerso(clips) ? 'choisi' : 'de prise'}</small></button>
        <button data-o="tous">${I.reglages}<b>Tous les clips</b><small>son, coupes</small></button>
        ${hors ? `<button data-o="cote">${I.oeilBarre}<b>Mis de côté</b><small>${pluriel(hors, 'clip')}</small></button>` : ''}
      </div>
      <p class="aide petit">Fais glisser la frise pour te promener dans le film. Touche un clip pour le couper et régler son son, une bande de musique pour la couper, la fondre ou la faire reprendre, et un rond ${I.transition} pour changer une transition.</p>`;
    $$('[data-o]', $('#panneau')).forEach(b => b.onclick = () => ({
      transitions: feuilleTransitions, musique: () => choisir({ type: 'musique' }), ordre: feuilleOrdre, tous: feuilleTous, cote: feuilleCote,
    })[b.dataset.o]());
  };

  const panneauClip = (c) => {
    const M = E.chrono.morceaux, m = M.find(x => x.c.id === c.id);
    const D = c.dureeMs;
    $('#panneau').innerHTML = `<div class="ed-entete">${avatar(c.auteur, 'mini')}<b>Clip ${m ? m.i + 1 : ''} · ${esc(c.auteur)}</b><span>${heureTxt(c.debut)} · <em id="pc-duree">${dixiemes(dureeEff(c))}</em></span>
        <button class="icone petit" id="pc-fermer" aria-label="Fermer">${I.fermer}</button></div>
      ${seul ? `<button class="bouton large ${c.horsFilm ? '' : 'secondaire'} pc-cote-seul" id="pc-cote-seul">${c.horsFilm ? `${I.oeil} Remettre dans le film` : `${I.oeilBarre} Mettre de côté`}</button>
      <p class="aide petit">${c.horsFilm ? 'Cette vidéo est mise de côté : elle reste dans le projet, mais pas dans le film.' : 'Mise de côté, la vidéo reste dans le projet mais n\'est pas dans le film.'}</p>` : ''}
      ${seul ? `<div class="etiquette">${I.ciseaux} Début et fin</div>
      <p class="aide petit">Glisse les poignées de la bande au-dessus : la partie grisée n'est pas dans la vidéo, mais elle est gardée, tu peux revenir en arrière quand tu veux.</p>
      <div class="coupe-legende"><span id="pc-d"></span><button class="puce" id="pc-sanscoupe">Toute la vidéo</button><span id="pc-f"></span></div>` : ''}
      <div ${seul ? 'hidden' : ''}><div class="etiquette">${I.ciseaux} Couper <small>glisse les poignées : l'aperçu montre l'image</small></div>
      <div class="pellicule" id="pell"><div class="pell-images" id="pell-images">${c.miniature ? Array(8).fill(`<i ${fondImage(c.miniature)}></i>`).join('') : ''}</div>
        <i class="pell-ombre g"></i><i class="pell-ombre d"></i><i class="pell-cadre"></i>
        <span class="pell-poignee g" data-p="g"></span><span class="pell-poignee d" data-p="d"></span></div>
      ${seul ? '' : '<div class="coupe-legende"><span id="pc-d"></span><button class="puce" id="pc-sanscoupe">Sans coupe</button><span id="pc-f"></span></div>'}</div>
      <div class="etiquette">Vitesse <small>${vit(c) > 1 ? 'accélérée' : vit(c) < 1 ? 'ralentie' : 'normale'}</small></div>
      <div class="segments segments-vitesse" id="pc-vitesse">${VITESSES.map(v => `<button data-v="${v}" class="${v === vit(c) ? 'actif' : ''}">${texteVitesse(v)}</button>`).join('')}</div>
      <div class="etiquette">Rotation</div>
      <div class="rangee-rotation"><button class="bouton petit secondaire" id="pc-tourner-g">${I.remettre} Gauche</button>
        <b id="pc-angle">${angle(c)}°</b>
        <button class="bouton petit secondaire" id="pc-tourner-d"><span class="miroir-icone">${I.remettre}</span> Droite</button></div>
      <div class="etiquette">Zoom dans l'image <small>pince l'aperçu, glisse pour cadrer</small></div>
      <div class="curseur curseur-son"><button class="icone petit" id="pc-centre" aria-label="Recentrer">${I.remettre}</button>
        <input type="range" id="pc-zoom" min="1" max="4" step="0.05" value="${c.cadre?.z || 1}"><b id="pc-zoom-v">${(c.cadre?.z || 1).toFixed(1).replace('.', ',')}×</b></div>
      <div class="etiquette">Son de la vidéo</div>
      <div class="curseur curseur-son"><button class="icone petit" id="pc-muet" aria-label="Couper le son">${(c.volume ?? 1) === 0 ? I.sonCoupe : I.son}</button>
        <input type="range" id="pc-vol" min="0" max="2" step="0.05" value="${c.volume ?? 1}"><b id="pc-vol-v">${texteVolume(c.volume ?? 1)}</b></div>
      ${!seul && etat.musique ? `<div class="etiquette">${I.musique} Musique pendant ce clip</div>
      <label class="curseur"><span>Musique</span><input type="range" id="pc-mus" min="0" max="2" step="0.05" value="${c.musiqueIci ?? 1}"><b id="pc-mus-v">${texteVolume(c.musiqueIci ?? 1)}</b></label>` : ''}
      <div class="ed-actions" ${seul ? 'hidden' : ''}>
        <button id="pc-seule">${I.ciseaux}Vidéo seule</button>
        <button id="pc-avant" ${!m || m.i === 0 ? 'disabled' : ''}>${I.retour}Avant</button>
        <button id="pc-apres" ${!m || m.i === M.length - 1 ? 'disabled' : ''}><span class="tourne">${I.retour}</span>Après</button>
        ${m && m.i < M.length - 1 ? `<button id="pc-trans">${I.transition}${NOMS_TRANSITIONS[m.type]}</button>` : ''}
        <button id="pc-cote">${I.oeilBarre}Mettre de côté</button>
      </div>`;
    $('#pc-fermer').onclick = fermerSel;
    const pell = $('#pell');
    const peindre = () => {
      const a = (c.coupeDebut || 0) / D * 100, b = (c.coupeFin ?? D) / D * 100;
      $('.pell-ombre.g', pell).style.width = `${a}%`; $('.pell-ombre.d', pell).style.width = `${100 - b}%`;
      $('.pell-cadre', pell).style.left = `${a}%`; $('.pell-cadre', pell).style.right = `${100 - b}%`;
      $('.pell-poignee.g', pell).style.left = `${a}%`; $('.pell-poignee.d', pell).style.left = `${b}%`;
      $('#pc-d').textContent = dixiemes(c.coupeDebut || 0); $('#pc-f').textContent = dixiemes(c.coupeFin ?? D);
      $('#pc-duree').textContent = dixiemes(dureeEff(c));
    };
    peindre();
    const enMs = (x) => { const r = pell.getBoundingClientRect(); return Math.max(0, Math.min(D, (x - r.left) / r.width * D)); };
    pell.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const poi = e.target.closest('.pell-poignee');
      let quoi = poi?.dataset.p;
      if (!quoi) { // toucher la pellicule : voir l'image, ou attraper la poignée la plus proche
        const ms = enMs(e.clientX), a = c.coupeDebut || 0, b = c.coupeFin ?? D;
        if (Math.abs(ms - a) < D * 0.06) quoi = 'g'; else if (Math.abs(ms - b) < D * 0.06) quoi = 'd';
        else { montrerClip(c, ms / 1000); return; }
      }
      pell.classList.add('actif');
      const bouge = (ev) => {
        let ms = Math.round(enMs(ev.clientX) / 50) * 50;
        if (quoi === 'g') { ms = Math.min(ms, (c.coupeFin ?? D) - 300); c.coupeDebut = ms > 50 ? ms : 0; }
        else { ms = Math.max(ms, (c.coupeDebut || 0) + 300); c.coupeFin = ms < D - 50 ? ms : null; }
        peindre();
        montrerClip(c, (quoi === 'g' ? (c.coupeDebut || 0) : (c.coupeFin ?? D)) / 1000 - (quoi === 'd' ? 0.04 : 0));
      };
      const fin = async () => {
        removeEventListener('pointermove', bouge); removeEventListener('pointerup', fin); removeEventListener('pointercancel', fin);
        pell.classList.remove('actif');
        await local.clips.ecrire(c);
        dessinerFrise();
        const m2 = E.chrono.morceaux.find(x => x.c.id === c.id);
        if (m2) { E.t = quoi === 'g' ? m2.debut : m2.debut + m2.duree - 0.05; frise.scrollLeft = E.t * E.pps; afficherTemps(); }
      };
      addEventListener('pointermove', bouge); addEventListener('pointerup', fin); addEventListener('pointercancel', fin);
      bouge(e);
    });
    // vraies images du clip
    (async () => {
      try {
        if (!E.images.has(c.id)) E.images.set(c.id, await imagesClip(c, await urlDe(c)));
        const el = $('#pell-images'); if (el && E.sel?.id === c.id) el.innerHTML = E.images.get(c.id).map(x => `<i ${fondImage(x)}></i>`).join('');
      } catch (_) {}
    })();
    $('#pc-sanscoupe').onclick = async () => { c.coupeDebut = 0; c.coupeFin = null; await local.clips.ecrire(c); peindre(); dessinerFrise(); if (seul) allerA(0); };
    let avantMuet = (c.volume ?? 1) || 1;
    const regler = async (v, enregistrer = true) => {
      c.volume = Math.round(v * 20) / 20; if (c.volume > 0) avantMuet = c.volume;
      $('#pc-vol').value = c.volume; $('#pc-vol-v').textContent = texteVolume(c.volume);
      $('#pc-muet').innerHTML = c.volume === 0 ? I.sonCoupe : I.son;
      if (enregistrer) { await local.clips.ecrire(c); dessinerFrise(); }
    };
    $('#pc-vol').oninput = (e) => regler(Number(e.target.value), false); // pendant la lecture, on entend le changement tout de suite
    $('#pc-vol').onchange = async (e) => {
      await regler(Number(e.target.value));
      if (!E.lecture) { const m2 = E.chrono.morceaux.find(x => x.c.id === c.id); if (m2) { allerA(Math.max(m2.debut, Math.min(E.t, m2.debut + m2.duree - 1.5))); jouer(); } }
    };
    $('#pc-muet').onclick = () => regler(c.volume === 0 ? avantMuet : 0);
    const voirClip = async () => { const m2 = E.chrono.morceaux.find(x => x.c.id === c.id); if (m2 && clipAffiche()?.id !== c.id) await montrer(Math.max(m2.debut, Math.min(E.t, m2.debut + m2.duree - 0.05))); };
    $('#pc-zoom').oninput = async (e) => { await voirClip(); const z = Number(e.target.value); c.cadre = z > 1.01 ? { x: 0, y: 0, ...c.cadre, z } : null; majCadre(); };
    $('#pc-zoom').onchange = () => local.clips.ecrire(c);
    $('#pc-centre').onclick = async () => { await voirClip(); c.cadre = null; await local.clips.ecrire(c); majCadre(); };
    // vitesse : le clip devient plus court ou plus long dans le film
    $('#pc-vitesse').onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      pause();
      const v = Number(b.dataset.v), m0 = E.chrono.morceaux.find(x => x.c.id === c.id);
      const avant = m0 ? Math.max(0, E.t - m0.debut) * vit(c) : 0; // même image qu'avant
      c.vitesse = v === 1 ? undefined : v;
      await local.clips.ecrire(c);
      dessinerFrise(); dessinerPanneau();
      const m2 = E.chrono.morceaux.find(x => x.c.id === c.id);
      if (m2) { allerA(m2.debut + Math.min(m2.duree - 0.05, avant / v)); jouer(); }
    };
    const tourner = async (d) => {
      pause(); await voirClip();
      c.rotation = (angle(c) + d + 360) % 360 || undefined;
      await local.clips.ecrire(c);
      $('#pc-angle').textContent = `${angle(c)}°`;
      cadrer(actif.el, clipAffiche());
    };
    $('#pc-tourner-g').onclick = () => tourner(-90);
    $('#pc-tourner-d').onclick = () => tourner(90);
    $('#pc-seule') && ($('#pc-seule').onclick = () => aller(`/p/${id}/video/${c.id}/film`));
    if ($('#pc-mus')) {
      $('#pc-mus').oninput = (e) => { c.musiqueIci = Number(e.target.value); $('#pc-mus-v').textContent = texteVolume(c.musiqueIci); };
      $('#pc-mus').onchange = async () => {
        await local.clips.ecrire(c);
        if (!E.lecture) { const m2 = E.chrono.morceaux.find(x => x.c.id === c.id); if (m2) { allerA(Math.max(m2.debut, Math.min(E.t, m2.debut + m2.duree - 1.5))); jouer(); } }
      };
    }
    const bouger = async (d) => {
      const f = film(), i = f.indexOf(c), autre = f[i + d]; if (!autre) return;
      const a = clips.indexOf(c), z = clips.indexOf(autre);
      clips[a] = autre; clips[z] = c;
      await garderOrdre(); dessinerFrise(); dessinerPanneau();
      const m2 = E.chrono.morceaux.find(x => x.c.id === c.id); allerA(m2.debut + 0.02);
    };
    $('#pc-avant').onclick = () => bouger(-1);
    $('#pc-apres').onclick = () => bouger(1);
    $('#pc-trans') && ($('#pc-trans').onclick = () => choisirRaccord(m.i));
    $('#pc-cote-seul') && ($('#pc-cote-seul').onclick = async () => {
      c.horsFilm = !c.horsFilm; await local.clips.ecrire(c); // partagé avec le projet (montage 1.17)
      apercu.classList.toggle('de-cote', !!c.horsFilm);
      toast(c.horsFilm ? `Vidéo mise de côté : elle ne sera pas dans le film${p.distant ? ' (pour tout le monde)' : ''}` : 'Vidéo remise dans le film');
      dessinerPanneau();
    });
    $('#pc-cote').onclick = async () => {
      c.horsFilm = true; await local.clips.ecrire(c);
      toast('Clip mis de côté : il ne sera pas dans le film'); fermerSel();
    };
  };

  const panneauMusiqueFilm = () => {
    const c = clips[0], v = c.musiqueIci ?? 1, a = ofs();
    $('#panneau').innerHTML = `<div class="ed-entete">${I.musique}<b>Musique du film</b><span>${etat.musique ? esc(etat.musique.nom) : 'aucune'}</span>
        <button class="icone petit" id="pm-fermer" aria-label="Fermer">${I.fermer}</button></div>
      ${etat.musique ? `<p class="aide petit">Ce qui joue pendant cette vidéo dans le film (de ${tempsTxt(a)} à ${tempsTxt(a + E.chrono.total)}). Le réglage change le film.</p>
        <label class="curseur"><span>Pendant cette vidéo</span><input type="range" id="pf-ici" min="0" max="2" step="0.05" value="${v}"><b id="pf-ici-v">${texteVolume(v)}</b></label>
        <label class="curseur"><span>Tout le film</span><input type="range" id="pf-tout" min="0" max="1.5" step="0.05" value="${etat.mixage.volume}"><b id="pf-tout-v">${Math.round(etat.mixage.volume * 100)} %</b></label>`
      : '<p class="aide">Le film n\'a pas encore de musique.</p>'}
      <a class="bouton large secondaire" href="#/p/${id}/montage">${I.ciseaux} Passages et chanson : dans le montage du film</a>`;
    $('#pm-fermer').onclick = fermerSel;
    const ecouter = () => { if (!E.lecture) { allerA(Math.max(0, Math.min(E.t, E.chrono.total - 2))); jouer(); } };
    if ($('#pf-ici')) {
      $('#pf-ici').oninput = (e) => { c.musiqueIci = Number(e.target.value); $('#pf-ici-v').textContent = texteVolume(c.musiqueIci); };
      $('#pf-ici').onchange = async () => { await local.clips.ecrire(c); dessinerMusique(); ecouter(); };
      $('#pf-tout').oninput = (e) => { etat.mixage.volume = Number(e.target.value); $('#pf-tout-v').textContent = `${Math.round(etat.mixage.volume * 100)} %`; };
      $('#pf-tout').onchange = async () => { await garderMixage(); ecouter(); };
    }
  };
  const panneauMusique = () => {
    if (dansFilm) return panneauMusiqueFilm();
    const total = E.chrono.total;
    const ps = etat.musique ? passagesEffectifs(etat.mixage, total) : [];
    const k = E.sel?.type === 'passage' ? E.sel.k : null;
    const x = ps.find(y => y.k === k);
    const dureeChanson = (audio.duration > 0 && isFinite(audio.duration)) ? audio.duration : (E.onde?.duree || 240);
    $('#panneau').innerHTML = `<div class="ed-entete">${I.musique}<b>${x ? `Passage ${ps.indexOf(x) + 1}` : 'Musique'}</b><span>${x ? `${tempsTxt(x.debut)} → ${tempsTxt(x.fin)}` : ''}</span>
        <button class="icone petit" id="pm-fermer" aria-label="Fermer">${I.fermer}</button></div>
      ${x ? `
      <div class="ed-actions">
        <button id="pm-debut">${I.entree}Commencer ici</button>
        <button id="pm-fin">${I.sortie}Arrêter ici</button>
        <button id="pm-couper">${I.ciseaux}Couper ici</button>
        <button id="pm-suppr" class="rouge">${I.poubelle}Supprimer</button>
      </div>
      <p class="aide petit">« ici » = la ligne blanche de la frise (${tempsTxt(E.t)}).</p>
      <div class="option-ligne"><div><b>${I.remettre} Reprendre la chanson</b><span>là où elle s'était arrêtée au passage d'avant</span></div>
        <label class="interrupteur"><input type="checkbox" id="pm-suite" ${x.suite ? 'checked' : ''} ${ps.indexOf(x) === 0 ? 'disabled' : ''}><i></i></label></div>
      <label class="curseur" ${x.suite ? 'hidden' : ''} id="pm-depuis-l"><span>Début dans la chanson</span><input type="range" id="pm-depuis" min="0" max="${Math.max(1, dureeChanson - 1).toFixed(1)}" step="0.5" value="${x.depuis}"><b id="pm-depuis-v">${tempsTxt(x.depuis)}</b></label>
      <label class="curseur"><span>Volume du passage</span><input type="range" id="pm-vol" min="0" max="2" step="0.05" value="${x.volume ?? 1}"><b id="pm-vol-v">${Math.round((x.volume ?? 1) * 100)} %</b></label>
      <label class="curseur"><span>Fondu d'entrée</span><input type="range" id="pm-fe" min="0" max="5" step="0.1" value="${x.fondEntree}"><b id="pm-fe-v">${dixiemes(x.fondEntree * 1000)}</b></label>
      <label class="curseur"><span>Fondu de sortie</span><input type="range" id="pm-fs" min="0" max="5" step="0.1" value="${x.fondSortie}"><b id="pm-fs-v">${dixiemes(x.fondSortie * 1000)}</b></label>
      <button class="bouton large discret" id="pm-tout">Voir toute la musique</button>` : `
      <div class="bloc-musique">${blocMusique(etat.musique, etat.mixage)}</div>
      ${etat.musique ? `<div class="etiquette">Passages <small>la musique joue sur les bandes de la frise</small></div>
        <div class="ed-liste-passages">${ps.map((y, j) => `<button class="puce" data-k="${y.k}">${j + 1} · ${tempsTxt(y.debut)} → ${tempsTxt(y.fin)}</button>`).join('') || '<span class="aide petit">Aucun passage</span>'}</div>
        <button class="bouton large secondaire" id="pm-ajouter">${I.plus} Ajouter un passage ici (${tempsTxt(E.t)})</button>` : ''}`}`;
    $('#pm-fermer').onclick = fermerSel;
    if (!x) {
      brancherMusique($('#panneau'), p, etat, async (musique) => {
        // le mode et le volume sont déjà enregistrés ; on ne redessine que si la chanson change
        if (musique?.blob === audio._blob) return;
        audio._blob = musique?.blob;
        if (!musique) etat.mixage.passages = null;
        await chargerMusique(); await garderMixage(); dessinerFrise(); dessinerPanneau();
      }, cleM);
      $$('.ed-liste-passages [data-k]', $('#panneau')).forEach(b => b.onclick = () => {
        const y = ps.find(z => z.k === Number(b.dataset.k)); choisir({ type: 'passage', k: y.k }); allerA(y.debut + 0.02);
      });
      $('#pm-ajouter') && ($('#pm-ajouter').onclick = async () => {
        if (ps.some(y => E.t >= y.debut - 0.05 && E.t < y.fin)) return toast('Il y a déjà de la musique ici : déplace la ligne blanche dans un trou.');
        materialiser();
        const suivant = ps.find(y => y.debut > E.t);
        etat.mixage.passages.push({ debut: E.t, fin: suivant ? suivant.debut : null, depuis: 0, suite: ps.some(y => y.fin <= E.t), fondEntree: 0.5, fondSortie: 1 });
        await garderMixage(); choisir({ type: 'passage', k: etat.mixage.passages.length - 1 });
      });
      return;
    }
    const src = () => { materialiser(); return etat.mixage.passages[x.k]; };
    const voisins = () => {
      const autres = passagesEffectifs(etat.mixage, total).filter(y => y.k !== x.k);
      return { avant: Math.max(0, ...autres.filter(y => y.debut < x.debut).map(y => y.fin)), apres: Math.min(total, ...autres.filter(y => y.debut > x.debut).map(y => y.debut)) };
    };
    const apres = async (redessinerPanneau = true) => { await garderMixage(); dessinerFrise(); if (redessinerPanneau) dessinerPanneau(); };
    $('#pm-debut').onclick = async () => {
      const v = voisins(), s = src(); s.debut = Math.max(v.avant, Math.min(E.t, x.fin - 0.5)); await apres();
    };
    $('#pm-fin').onclick = async () => {
      const v = voisins(), s = src(); const f = Math.min(v.apres, Math.max(E.t, x.debut + 0.5)); s.fin = f >= total - 0.05 ? null : f; await apres();
    };
    $('#pm-couper').onclick = async () => {
      if (E.t <= x.debut + 0.3 || E.t >= x.fin - 0.3) return toast('Place la ligne blanche au milieu du passage pour le couper.');
      const s = src();
      const nouveau = { debut: E.t, fin: s.fin, suite: true, fondEntree: 0, fondSortie: s.fondSortie };
      s.fin = E.t; s.fondSortie = 0;
      etat.mixage.passages.push(nouveau);
      await garderMixage();
      toast('Passage coupé en deux : déplace le début du 2ᵉ, ou supprime-le');
      choisir({ type: 'passage', k: etat.mixage.passages.length - 1 });
    };
    $('#pm-suppr').onclick = async () => {
      materialiser(); etat.mixage.passages.splice(x.k, 1);
      await garderMixage(); choisir({ type: 'musique' });
    };
    $('#pm-tout').onclick = () => choisir({ type: 'musique' });
    $('#pm-suite').onchange = async (e) => { const s = src(); s.suite = e.target.checked; if (!s.suite) s.depuis = x.depuis; await apres(); };
    const curseur = (idc, champ, txt) => {
      const el = $('#' + idc);
      el.oninput = async () => { src()[champ] = Number(el.value); $(`#${idc}-v`).textContent = txt(Number(el.value)); await apres(false); };
      el.onchange = () => { allerA(champ === 'fondSortie' ? Math.max(x.debut, x.fin - Number(el.value) - 1) : x.debut); jouer(); };
    };
    curseur('pm-depuis', 'depuis', tempsTxt);
    curseur('pm-fe', 'fondEntree', (v) => dixiemes(v * 1000));
    curseur('pm-fs', 'fondSortie', (v) => dixiemes(v * 1000));
    curseur('pm-vol', 'volume', (v) => `${Math.round(v * 100)} %`);
  };
  const materialiser = () => { if (!etat.mixage.passages) etat.mixage.passages = [passageDefaut(E.chrono.total)]; };

  function dessinerPanneau() {
    const s = E.sel;
    if (s?.type === 'clip') { const c = clips.find(x => x.id === s.id); if (c && (seul || !c.horsFilm)) return panneauClip(c); }
    if (s?.type === 'musique' || s?.type === 'passage') return panneauMusique();
    E.sel = null; panneauGeneral();
  }

  // --- feuilles ---
  const feuilleTransitions = () => boite(`<h2>Transitions</h2><p class="aide">Pour tout le film ; touche un rond ${I.transition} dans la frise pour changer un seul raccord.</p>
      <div class="grille-transitions">${Object.entries(NOMS_TRANSITIONS).map(([k, n]) =>
        `<button class="vignette-transition ${k === trans.type ? 'actif' : ''}" data-t="${k}"><i class="tr-${k}"></i>${n}</button>`).join('')}</div>
      <div class="etiquette">Durée</div>
      <div class="segments" id="f-duree">${DUREES_TRANSITION.map(x => `<button data-v="${x.v}" class="${Math.abs(trans.duree - x.v) < 0.01 ? 'actif' : ''}">${x.n}<small>${String(x.v).replace('.', ',')} s</small></button>`).join('')}</div>
      ${Object.keys(trans.raccords).length ? `<button class="bouton large discret" id="f-raz">${I.remettre} Oublier les ${pluriel(Object.keys(trans.raccords).length, 'raccord')} réglés à part</button>` : ''}
      <div class="rangee"><button class="bouton" data-a="ok">OK</button></div>`, (f, fe) => {
    f.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-t]'), d = e.target.closest('#f-duree button');
      if (t) { trans.type = t.dataset.t; $$('[data-t]', f).forEach(x => x.classList.toggle('actif', x === t)); }
      if (d) { trans.duree = Number(d.dataset.v); $$('#f-duree button', f).forEach(x => x.classList.toggle('actif', x === d)); }
      if (e.target.closest('#f-raz')) { trans.raccords = {}; e.target.closest('#f-raz').remove(); }
      if (t || d || e.target.closest('#f-raz')) { await garderTrans(); dessinerFrise(); dessinerPanneau(); }
      if (e.target.closest('[data-a=ok]')) fe();
    });
  });
  const feuilleOrdre = () => {
    const lignes = () => film().map((c, i) => `<div class="ordre-ligne" data-id="${c.id}"><span class="ordre-poignee">${I.poignee}</span>
        <i ${fondImage(c.miniature)}></i><b>${i + 1}</b><span>${esc(c.auteur)} · ${heureTxt(c.debut)}<small>${dixiemes(dureeEff(c))}</small></span></div>`).join('');
    boite(`<h2>Ordre des clips</h2><p class="aide">Glisse un clip par sa poignée ${I.poignee}.</p>
      <div class="liste-ordre" id="liste-ordre">${lignes()}</div>
      <div class="rangee"><button class="bouton discret" id="o-prise">${I.remettre} Ordre de prise</button><button class="bouton" data-a="ok">OK</button></div>`, (f, fe) => {
      const liste = $('#liste-ordre', f);
      const appliquer = async (ids) => {
        const hors = clips.filter(c => c.horsFilm);
        clips = [...ids.map(x => clips.find(c => c.id === x)), ...hors];
        await garderOrdre(); dessinerFrise(); dessinerPanneau();
        $$('.ordre-ligne b', liste).forEach((b, i) => b.textContent = i + 1);
      };
      rendreTriable(liste, '.ordre-ligne', '.ordre-poignee', appliquer);
      $('#o-prise', f).onclick = async () => {
        clips.sort((a, b) => a.debut - b.debut); await local.reglages.ecrire('ordre:' + id, null);
        liste.innerHTML = lignes(); dessinerFrise(); dessinerPanneau();
      };
      $('[data-a=ok]', f).onclick = fe;
    });
  };
  const feuilleTous = () => boite(`<h2>Tous les clips</h2>
      <button class="ligne-menu" data-tous="son">${I.musique} Son normal partout</button>
      <button class="ligne-menu" data-tous="faible">${I.musique} Son faible partout</button>
      <button class="ligne-menu" data-tous="muet">${I.sonCoupe} Couper le son de toutes les vidéos</button>
      <button class="ligne-menu" data-tous="couper">${I.ciseaux} Enlever toutes les coupes</button>`, (f, fe) => {
    $$('[data-tous]', f).forEach(b => b.onclick = async () => {
      for (const c of clips) {
        if (b.dataset.tous === 'son') c.volume = 1;
        if (b.dataset.tous === 'faible') c.volume = 0.35;
        if (b.dataset.tous === 'muet') c.volume = 0;
        if (b.dataset.tous === 'couper') { c.coupeDebut = 0; c.coupeFin = null; }
        await local.clips.ecrire(c);
      }
      fe(); toast('Fait'); dessinerFrise(); dessinerPanneau();
    });
  });
  const feuilleCote = () => boite(`<h2>Clips mis de côté</h2><p class="aide">Ils ne sont pas dans le film.</p>
      <div class="liste-ordre">${clips.filter(c => c.horsFilm).map(c => `<div class="ordre-ligne" data-id="${c.id}"><i ${fondImage(c.miniature)}></i>
        <span>${esc(c.auteur)} · ${heureTxt(c.debut)}<small>${dixiemes(dureeEff(c))}</small></span><button class="bouton petit secondaire" data-remettre="${c.id}">Remettre</button></div>`).join('')}</div>`, (f, fe) => {
    $$('[data-remettre]', f).forEach(b => b.onclick = async () => {
      const c = clips.find(x => x.id === b.dataset.remettre); c.horsFilm = false; await local.clips.ecrire(c);
      b.closest('.ordre-ligne').remove(); dessinerFrise(); dessinerPanneau();
      if (!clips.some(x => x.horsFilm)) fe();
    });
  });

  $('#creer').onclick = () => { pause(); creerFilm(p, seul, dansFilm); };
  if (seul) E.sel = { type: 'clip', id: seul }; // on arrive directement sur les coupes
  E.pps = seul ? Math.max(8, Math.min(160, (frise.clientWidth / 2 - 30) / Math.max(0.5, clips[0].dureeMs / 1000)))
    : Math.max(24, Math.min(90, frise.clientWidth * 3.5 / Math.max(1, chronologie(film(), trans).total)));
  audio._blob = etat.musique?.blob;
  await chargerMusique();
  dessinerFrise();
  dessinerPanneau();
  montrer(0);
}

async function creerFilm(p, seul = null, avecFilm = false) {
  const tous = (await local.clips.duProjet(p.id)).filter(c => !c.retire && (!seul || c.id === seul));
  const rm = await reglagesMontage(p.id);
  const trans = rm.trans;
  const dansFilm = seul ? tous : ordonner(tous.filter(c => !c.horsFilm), rm.ordre);
  if (!dansFilm.length) return toast('Aucun clip dans le film.');
  // vidéo seule ouverte depuis le film : elle part avec la musique du film à ce moment-là
  let fenetre = null;
  if (seul && avecFilm) {
    const f = ordonner((await local.clips.duProjet(p.id)).filter(c => !c.retire && !c.horsFilm), rm.ordre);
    const ch = chronologie(f, trans), m = ch.morceaux.find(x => x.c.id === seul);
    if (m) fenetre = { a: m.debut, b: m.debut + dureeEff(m.c) / 1000, total: ch.total, zones: zonesMusique(ch), v: m.c.musiqueIci ?? 1 };
  }
  const cleM = seul && !fenetre ? `${p.id}:${seul}` : p.id;
  const etat = { musique: await nuage.musiquePrete(cleM, await local.reglages.lire('musique:' + cleM, null)), mixage: { ...mixageDefaut, ...(await local.reglages.lire('mixage:' + cleM, {})) } };
  const reglages = dansFilm.filter(c => (c.volume ?? 1) !== 1 || c.coupeDebut || c.coupeFin != null || vit(c) !== 1 || angle(c)).length;
  const formatQualite = `<div class="etiquette">Format</div>
      <div class="segments" data-nom="format">
        <button data-v="vertical" class="actif"><span class="forme v"></span>Vertical<small>téléphone, stories</small></button>
        <button data-v="horizontal"><span class="forme h"></span>Horizontal<small>télé, ordinateur</small></button></div>
      <div class="etiquette">Qualité</div>
      <div class="segments" data-nom="qualite">${[['max', 'Full HD', 'le plus net'], ['normale', 'HD', 'plus rapide'], ['rapide', 'Léger', 'pour envoyer']].map(([v, n, d]) =>
        `<button data-v="${v}" class="${(localStorage.getItem('instants-qualite') || 'max') === v ? 'actif' : ''}">${n}<small>${d}</small></button>`).join('')}</div>`;
  const choix = await new Promise((ok) => {
    boite(seul ? `<h2>Exporter la vidéo</h2>
      <p class="aide">Vidéo de ${esc(dansFilm[0].auteur)} · ${dureeTxt(dureeEff(dansFilm[0]))}${reglages ? ' · retouchée' : ''}</p>
      ${formatQualite}
      <div class="etiquette">Musique</div>
      ${fenetre ? `<p class="aide">${etat.musique ? `Celle du film à ce moment-là : ${esc(etat.musique.nom)}` : 'Le film n\'a pas de musique.'}</p>` : `<div class="bloc-musique">${blocMusique(etat.musique, etat.mixage)}</div>`}
      <div class="rangee"><button class="bouton discret" data-a="non">Annuler</button><button class="bouton" data-a="oui">${I.partager} Exporter</button></div>`
    : `<h2>Créer le film</h2>
      <p class="aide" id="resume-film">${pluriel(dansFilm.length, 'clip')}, ${ordrePerso(dansFilm) ? "dans l'ordre choisi" : "dans l'ordre où ils ont été pris"} · <span class="duree-film">${dureeTxt(dureeFilm(dansFilm, trans))}</span>${tous.length > dansFilm.length ? ` · ${tous.length - dansFilm.length} mis de côté` : ''}${reglages ? ` · ${pluriel(reglages, 'clip')} retouché${reglages > 1 ? 's' : ''}` : ''}</p>
      <a class="lien-montage" href="#/p/${p.id}/montage">${I.ciseaux}<span><b>Montage avancé</b><small>frise, coupes à l'image près, son, musique en passages</small></span>${I.retour}</a>
      <div class="etiquette">Transitions</div>
      <div class="segments" data-nom="transition">${[...new Set(['aucune', 'fondu', 'noir', 'hasard', trans.type])].map(k =>
        `<button data-v="${k}" class="${k === trans.type ? 'actif' : ''}">${k === 'noir' ? 'Noir' : NOMS_TRANSITIONS[k]}</button>`).join('')}</div>
      ${formatQualite}
      <div class="etiquette">Musique</div>
      <div class="bloc-musique">${blocMusique(etat.musique, etat.mixage)}</div>
      <p class="aide petit">Spotify, Deezer et Apple Music ne laissent pas utiliser leurs morceaux dans une vidéo : prends un fichier audio téléchargé (par exemple de la musique libre de droits).</p>
      <div class="rangee"><button class="bouton discret" data-a="non">Annuler</button><button class="bouton" data-a="oui">${I.film} Créer</button></div>`, (f, fe) => {
      $$('.segments[data-nom=format], .segments[data-nom=qualite]', f).forEach(s => s.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        $$('button', s).forEach(x => x.classList.toggle('actif', x === b));
      }));
      if (!fenetre) brancherMusique(f, p, etat, null, cleM);
      $('.segments[data-nom=transition]', f)?.addEventListener('click', async (e) => {
        const b = e.target.closest('button'); if (!b) return;
        $$('.segments[data-nom=transition] button', f).forEach(x => x.classList.toggle('actif', x === b));
        trans.type = b.dataset.v; await local.reglages.ecrire('transitions:' + p.id, trans);
        $('.duree-film', f).textContent = dureeTxt(dureeFilm(dansFilm, trans));
      });
      const val = (nom) => $(`.segments[data-nom=${nom}] .actif`, f).dataset.v;
      $('.lien-montage', f) && ($('.lien-montage', f).onclick = () => { fe(); ok(null); });
      $('[data-a=non]', f).onclick = () => { fe(); ok(null); };
      $('[data-a=oui]', f).onclick = () => { fe(); localStorage.setItem('instants-qualite', val('qualite')); ok({ format: val('format'), qualite: val('qualite') }); };
    });
  });
  if (!choix) return;
  let barre, texte;
  const fermerProgres = boite(`<div class="montage-encours"><span class="roue grande"></span><h2>Montage en cours</h2>
    <div class="jauge"><b></b></div><p class="aide" id="etape">…</p>
    <p class="aide petit">Ça peut prendre quelques minutes. Si tu quittes l'appli, le film est gardé tout seul dans le projet dès qu'il est fini.</p></div>`, (f) => { barre = $('.jauge b', f); texte = $('#etape', f); });
  const progres = (x, t) => { barre.style.width = `${Math.round(x * 100)}%`; texte.textContent = `${t} — ${Math.round(x * 100)} %`; };
  exportEnCours = true;
  garderEcranAllume();
  try {
    let liste;
    if (seul) {
      const c = dansFilm[0];
      if (!c.blob) { progres(0.02, 'Récupération de la vidéo'); await nuage.telecharger(c); }
      liste = [{ ...c, transition: 'aucune' }];
    } else liste = avecTransitions(ordonner((await toutTelecharger(p.id, (x, t) => progres(x * 0.1, t))).filter(c => !c.horsFilm), rm.ordre), trans);
    const { monter } = await import('./montage.js');
    const ch = chronologie(liste, trans);
    const passages = !etat.musique ? null : fenetre
      ? passagesFenetre(passagesEffectifs(etat.mixage, fenetre.total), fenetre.a, fenetre.b, 0.3).map(x => ({ ...x, volume: (x.volume ?? 1) * fenetre.v }))
      : passagesEffectifs(etat.mixage, ch.total);
    if (fenetre && etat.musique && !passages.length) etat.musique = null; // pas de musique pendant ce clip dans le film
    const film = await monter(liste, { ...choix, musique: etat.musique || null, modeMusique: etat.mixage.mode, volumeMusique: etat.mixage.volume, dureeTransition: trans.duree,
      passages, zonesMusique: fenetre ? [] : zonesMusique(ch), progres: (x, t) => progres(0.1 + x * 0.9, t) });
    fermerProgres();
    const base = p.nom.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'film';
    const nom = seul ? `${base} - ${dansFilm[0].auteur.replace(/[^\p{L}\p{N} _-]/gu, '')} ${heureTxt(dansFilm[0].debut).replace(':', 'h')}.mp4` : `${base}.mp4`;
    garderDansDocuments(film, nom);
    // sauvegarde automatique : on le retrouve dans le projet (« Dernier film »), même si on avait quitté l'appli
    try { await local.reglages.ecrire('film:' + p.id, { nom, blob: film, date: Date.now(), seul: !!seul }); } catch (e) { console.warn(e); }
    if (document.hidden) {
      // fini pendant qu'on était ailleurs : on ferme le moteur de montage, et on montre le film au retour
      (await import('./montage.js')).arreterMoteur();
      enPause.filmPret = () => montrerFilm(p, film, nom, seul);
    } else montrerFilm(p, film, nom, seul);
  } catch (e) {
    fermerProgres();
    if (enPause.exportCoupe) enPause.message = 'Le montage s\'est arrêté quand tu as quitté l\'appli. Relance-le, et garde l\'écran allumé.';
    else { toast('Montage impossible : ' + e.message, 6000); console.error(e); }
  } finally { exportEnCours = false; lacherEcran(); }
}

function montrerFilm(p, film, nom, seul) {
  boite(`<h2>${seul ? 'La vidéo est prête' : 'Le film est prêt'}</h2><div class="apercu-cadre"><video class="apercu" controls playsinline src="${URL.createObjectURL(film)}"></video></div>
    <p class="aide">${esc(nom)} · ${tailleTxt(film.size)} · gardé dans le projet</p>
    <button class="bouton large" data-a="partager">${I.partager} Enregistrer / envoyer</button>`, (f) => {
    $('[data-a=partager]', f).onclick = () => partager([{ blob: film, nom }], p.nom).catch(e => toast(e.message));
  }, 'fiche');
}

// Pendant un montage, l'écran ne s'éteint pas tout seul (sinon le téléphone met l'appli en pause).
let verrouEcran = null;
async function garderEcranAllume() {
  try { if (exportEnCours && !document.hidden && !verrouEcran) { verrouEcran = await navigator.wakeLock?.request('screen'); verrouEcran?.addEventListener('release', () => { verrouEcran = null; }); } } catch (_) {}
}
function lacherEcran() { try { verrouEcran?.release(); } catch (_) {} verrouEcran = null; }

async function ecranReglages() {
  const conf = await nuage.configuration();
  app.innerHTML = `<header class="barre"><a class="icone" href="#/" aria-label="Retour">${I.retour}</a><div class="titre">Réglages</div><span class="icone"></span></header>
    <main class="reglages">
      <label class="etiquette" for="prenom">Ton prénom (affiché sur tes clips)</label>
      <input class="champ" id="prenom" value="${esc(prenom)}" maxlength="40">
      <h2 class="section">Partage en ligne</h2>
      <div class="option-ligne"><div><b>${nuage.actif() ? `${I.nuage} Connecté` : 'Désactivé'}</b>
        <span>${conf.integree ? 'Le serveur de partage est intégré à l\'appli.' : 'Saisis l\'adresse et la clé publique de ton projet Supabase.'}</span></div></div>
      ${conf.integree ? '' : `
      <label class="etiquette">Adresse Supabase (Project URL)</label>
      <input class="champ" id="url" value="${esc(conf.url)}" placeholder="https://xxxx.supabase.co">
      <label class="etiquette">Clé publique (anon / publishable)</label>
      <input class="champ" id="cle" value="${esc(conf.cle)}" placeholder="sb_publishable_…">`}
      <button class="bouton large" id="enregistrer">Enregistrer</button>
      <h2 class="section">Qualité de tournage</h2>
      <div class="segments" id="tournage">${[['fullhd', 'Full HD', 'le plus beau'], ['hd', 'HD', 'prend 2× moins de place']].map(([v, n, d]) =>
        `<button data-v="${v}" class="${(localStorage.getItem('instants-tournage') || 'fullhd') === v ? 'actif' : ''}">${n}<small>${d}</small></button>`).join('')}</div>
      <h2 class="section">Apparence</h2>
      <div class="segments" id="theme">${[['auto', 'Automatique', 'comme le téléphone'], ['clair', 'Clair', ''], ['sombre', 'Sombre', '']].map(([v, n, d]) =>
        `<button data-v="${v}" class="${(localStorage.getItem('instants-theme') || 'auto') === v ? 'actif' : ''}">${n}${d ? `<small>${d}</small>` : ''}</button>`).join('')}</div>
      <h2 class="section">Application</h2>
      <div class="option-ligne"><div><b>Version ${VERSION}</b><span>${natif ? 'Appli Android' : 'Version web (iPhone, ordinateur)'}</span></div>
        <button class="bouton petit secondaire" id="maj">Vérifier</button></div>
      ${natif ? '' : `<div class="option-ligne"><div><b>${I.telecharger} Appli Android</b><span>Fichier APK, à installer sur un téléphone Android</span></div>
        <a class="bouton petit" href="${APK}" download>Télécharger</a></div>`}
      <p class="aide petit">Les vidéos restent aussi sur ce téléphone. Pense à « Sauvegarder toutes les vidéos d'origine » (menu ⋯ d'un projet) de temps en temps : l'espace en ligne gratuit est limité à 1 Go.</p>
    </main>`;
  $('#maj').onclick = () => verifierMiseAJour(true);
  $('#tournage').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('#tournage button').forEach(x => x.classList.toggle('actif', x === b));
    localStorage.setItem('instants-tournage', b.dataset.v);
  });
  $('#theme').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('#theme button').forEach(x => x.classList.toggle('actif', x === b));
    localStorage.setItem('instants-theme', b.dataset.v); appliquerTheme(b.dataset.v);
  });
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


// ---------- thème clair / sombre ----------
// 'auto' suit le téléphone ; le choix est aussi lu dans index.html avant l'affichage (pas de flash).
function appliquerTheme(choix = localStorage.getItem('instants-theme') || 'auto') {
  if (choix === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme = choix;
  const sombre = choix === 'sombre' || (choix === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', sombre ? '#19181c' : '#f5f3f0');
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => appliquerTheme());
appliquerTheme();

// ---------- mises à jour ----------
// Le site (iPhone) et l'APK lisent version.json en ligne ; si une version plus récente existe, un bandeau le propose.
const VERSION = __VERSION__;
const SITE = 'https://elradiateur.github.io/instants/';
const APK = 'https://github.com/elradiateur/instants/releases/latest/download/Instants.apk';
const natif = estNatif();
const plusRecente = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
async function derniereVersion() {
  const url = (natif || location.hostname === 'localhost' ? SITE : './') + 'version.json?t=' + Date.now();
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('Version en ligne introuvable');
  return (await r.json()).version;
}
let majApresAutorisation = false;
async function mettreAJour() {
  if (natif) {
    // APK 1.5 et plus : téléchargé dans l'appli, puis l'installeur d'Android s'ouvre (un seul « Installer » à toucher).
    if (!Capacitor.isPluginAvailable('MiseAJour')) { location.href = APK; return; }
    let barre, texte;
    const fermer = boite(`<div class="montage-encours"><span class="roue grande"></span><h2>Mise à jour</h2>
      <div class="jauge"><b></b></div><p class="aide" id="maj-etape">Téléchargement de la nouvelle version…</p></div>`, (f) => { barre = $('.jauge b', f); texte = $('#maj-etape', f); });
    const ecoute = await MiseAJour.addListener('progres', ({ fraction }) => {
      barre.style.width = `${Math.round(fraction * 100)}%`; texte.textContent = `Téléchargement — ${Math.round(fraction * 100)} %`;
    });
    try {
      const { etat } = await MiseAJour.installer({ url: APK });
      fermer();
      if (etat === 'permission') {
        majApresAutorisation = true;
        toast('Autorise « Instants » à installer des applis, puis reviens : la mise à jour continuera toute seule.', 7000);
      } else toast('Touche « Installer » pour finir la mise à jour', 5000);
    } catch (e) {
      fermer();
      toast('Mise à jour impossible dans l\'appli (' + e.message + ') : téléchargement par le navigateur.', 5000);
      setTimeout(() => { location.href = APK; }, 1500);
    } finally { ecoute.remove(); }
    return;
  }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    for (const k of await caches.keys()) await caches.delete(k);
  } catch (_) {}
  location.reload();
}
let bandeauMaj = false;
async function verifierMiseAJour(signalerSiAJour = false) {
  try {
    const v = await derniereVersion();
    if (!plusRecente(v, VERSION)) { if (signalerSiAJour) toast(`Tu as la dernière version (${VERSION})`); return; }
    if (bandeauMaj) return;
    bandeauMaj = true;
    const b = document.createElement('div');
    b.className = 'bandeau-maj';
    b.innerHTML = `${I.remettre}<span><b>Nouvelle version ${esc(v)}</b><small>${natif ? 'Télécharge-la puis installe-la par-dessus : tes projets sont gardés.' : 'Touche pour recharger l\'appli.'}</small></span>
      <button class="bouton petit">${natif ? 'Télécharger' : 'Mettre à jour'}</button><button class="icone petit" aria-label="Plus tard">${I.fermer}</button>`;
    $('.bouton', b).onclick = mettreAJour;
    $('.icone', b).onclick = () => b.remove();
    document.body.appendChild(b);
  } catch (e) { if (signalerSiAJour) toast('Impossible de vérifier : ' + e.message); }
}

// ---------- veille : quand on quitte la page ou l'appli, tout s'arrête ; au retour, l'écran repart à zéro ----------
// Exception : le sélecteur de fichiers et le partage cachent aussi la page. Là, on met juste le son en pause.
const enPause = { dort: false, leger: false, dialogue: 0, exportCoupe: false, message: '', travail: null, filmPret: null };
document.addEventListener('click', (e) => { if (e.target.closest?.('input[type=file], label[for]')) enPause.dialogue = Date.now(); }, true);
window.addEventListener('instants-dialogue', () => { enPause.dialogue = Date.now(); });
function couperMedias() {
  document.querySelectorAll('video, audio').forEach(m => { try { m.pause(); } catch (_) {} });
}
function endormir() {
  if (enPause.dort) return;
  enPause.dort = true;
  couperMedias();
  if (Date.now() - enPause.dialogue < 4000) { enPause.leger = true; return; } // choix d'un fichier, partage : on revient tout de suite
  enPause.leger = false;
  enPause.travail = (async () => {
    clearInterval(sonde); sonde = null;
    try { await veille?.(); } catch (e) { console.warn(e); } // ex. le clip en train d'être filmé est gardé
    veille = null;
    try { nettoyer?.(); } catch (_) {} nettoyer = null; rafraichir = null;
    if (camera) { camera.fermer(); camera = null; }
    // un montage en cours continue (si le téléphone le laisse faire) : il sera gardé, puis le moteur fermé
    couperMedias();
  })();
}
async function reveiller() {
  if (!enPause.dort) return;
  enPause.dort = false;
  if (enPause.leger) { enPause.leger = false; return; }
  await enPause.travail;
  if (enPause.dort) return; // repartie entre-temps
  router();
  garderEcranAllume();
  if (enPause.filmPret) { const f = enPause.filmPret; enPause.filmPret = null; f(); }
  if (enPause.message) { toast(enPause.message, 7000); enPause.message = ''; }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) endormir(); else reveiller(); });
window.addEventListener('pagehide', () => endormir());
window.addEventListener('pageshow', (e) => { if (e.persisted || !document.hidden) reveiller(); });

// ---------- démarrage ----------
(async () => {
  prenom = await local.reglages.lire('prenom', '');
  await nuage.chargerEcart();
  try { await nuage.demarrer(); } catch (e) { console.warn(e); }
  window.addEventListener('online', () => { nuage.synchroniserHorloge(); nuage.envoyerEnAttente(() => rafraichir?.()); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) nuage.envoyerEnAttente(() => rafraichir?.()); });
  nuage.envoyerEnAttente();
  router();
  setTimeout(verifierMiseAJour, 2500);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (majApresAutorisation) { majApresAutorisation = false; mettreAJour(); } else verifierMiseAJour();
  });
})();
