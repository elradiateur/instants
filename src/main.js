import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import * as local from './stockage.js';
import * as nuage from './nuage.js';
import { Camera, dureeFichier } from './camera.js';
import { partager, garderDansDocuments, natif as estNatif } from './fichiers.js';
import { I } from './icones.js';

const app = document.getElementById('app');
const COULEURS = ['#ff7a59', '#4cc3ff', '#ffc94d', '#7ee08a', '#c99bff', '#ff86c1', '#52e3d3', '#ffa24c'];
let prenom = '';
let camera = null;
let rafraichir = null; // re-dessine l'écran courant
let sonde = null;      // minuterie de l'écran projet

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
  fond.innerHTML = `<div class="boite ${classe}"><div class="poignee"></div>${html}</div>`;
  document.body.appendChild(fond);
  requestAnimationFrame(() => fond.classList.add('ouvert'));
  const fermer = () => { fond.classList.remove('ouvert'); setTimeout(() => fond.remove(), 200); };
  fond.addEventListener('click', (e) => { if (e.target === fond) fermer(); });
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
function miniature(blob) {
  return new Promise((ok) => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    const url = URL.createObjectURL(blob);
    let fini = false;
    const fin = (r) => { if (fini) return; fini = true; URL.revokeObjectURL(url); ok(r); };
    v.onloadeddata = () => { v.currentTime = Math.min(0.3, (isFinite(v.duration) ? v.duration : 1) / 2); };
    v.onseeked = () => {
      try {
        const c = document.createElement('canvas');
        const r = v.videoWidth / v.videoHeight || 0.75;
        c.height = 240; c.width = Math.round(240 * r);
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        fin(c.toDataURL('image/jpeg', 0.72));
      } catch (_) { fin(null); }
    };
    v.onerror = () => fin(null);
    setTimeout(() => fin(null), 6000);
    v.src = url;
  });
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
  if ((m = r.match(/^\/p\/([\w-]+)\/montage$/))) return ecranMontage(m[1]);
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
    return { p, n: c.length, duree: c.reduce((s, x) => s + x.dureeMs, 0), images: c.slice(-4).map(x => x.miniature), dernier: c.at(-1)?.debut };
  }));
  const heure = new Date().getHours();
  const salut = heure < 5 || heure >= 18 ? 'Bonsoir' : 'Bonjour';
  app.innerHTML = `<header class="barre"><div class="logo petit">Instants</div>
      <button class="icone" id="reglages" aria-label="Réglages">${I.reglages}</button></header>
    <main class="accueil">
      <h1 class="salut">${salut} ${esc(prenom)}</h1>
      <p class="sous-titre">${infos.length ? 'Tes souvenirs à plusieurs' : 'Prêt pour un premier souvenir ?'}</p>
      ${!nuage.actif() ? `<div class="bandeau">${I.alerte}<span>Hors ligne : les projets restent sur ce téléphone. <a href="#/reglages">Réglages</a></span></div>` : ''}
      <div class="actions-accueil">
        <button class="tuile-action principale" id="nouveau"><span class="rond">${I.plus}</span><b>Nouveau projet</b><small>Anniversaire, vacances…</small></button>
        <button class="tuile-action" id="rejoindre" ${nuage.actif() ? '' : 'disabled'}><span class="rond">${I.groupe}</span><b>Rejoindre</b><small>Avec un code</small></button>
      </div>
      ${infos.length ? `<h2 class="section">Projets</h2><div class="liste-projets">${infos.map(({ p, n, duree, images, dernier }) => `
        <a class="carte-projet" href="#/p/${p.id}">
          ${mosaique(images)}
          <div class="voile"></div>
          <div class="carte-infos">
            <b>${esc(p.nom)}</b>
            <span>${pluriel(n, 'clip')} · ${dureeTxt(duree)}${dernier ? ` · ${esc(jourTxt(dernier))}` : ''}</span>
            ${p.gens?.length ? pileAvatars(p.gens) : p.distant ? '' : '<span class="etiquette-mini">sur ce téléphone</span>'}
          </div></a>`).join('')}</div>`
        : `<div class="vide">${I.film}<p>Crée un projet, puis envoie son code à la famille :<br>chacun filme de son côté, tout arrive au même endroit.</p></div>`}
    </main>`;
  $('#reglages').onclick = () => aller('/reglages');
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
    const liste = tous.filter(c => !c.retire);
    const retires = tous.filter(c => c.retire);
    const dansFilm = liste.filter(c => !c.horsFilm);
    const total = dansFilm.reduce((s, c) => s + c.dureeMs, 0);
    const taille = liste.reduce((s, c) => s + (c.taille || 0), 0);
    const attente = p.distant ? liste.filter(c => !c.envoye && !c.echec).length : 0;
    const echecs = p.distant ? liste.filter(c => c.echec).length : 0;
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
      return `<button class="tuile ${c.horsFilm ? 'hors' : ''}" data-id="${c.id}" aria-label="Clip de ${esc(c.auteur)} à ${heureTxt(c.debut)}">
        <span class="image" ${fondImage(c.miniature)}>${c.miniature ? '' : I.film}</span>
        ${avatar(c.auteur, 'mini')}${etat}
        ${c.horsFilm ? `<span class="hors-film">${I.oeilBarre}</span>` : ''}
        <span class="bas-tuile"><span>${heureTxt(c.debut)}${c.heureApprox ? '≈' : ''}</span><span>${dureeCourte(c.dureeMs)}</span></span>
      </button>`;
    };

    app.innerHTML = `<div class="projet">
      <header class="couverture">
        ${mosaique(liste.slice(-4).map(c => c.miniature), 'mosaique fond-couv')}
        <div class="voile"></div>
        <div class="barre transparente"><a class="icone verre" href="#/" aria-label="Retour">${I.retour}</a>
          <button class="icone verre" id="menu" aria-label="Options">${I.plus3}</button></div>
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
        ${liste.length ? jours.map(({ j, clips }) => `<h2 class="jour">${esc(j)}</h2><div class="grille-clips">${clips.map(tuile).join('')}</div>`).join('')
          : `<div class="vide">${I.camera}<p>Pas encore de clip.<br>Appuie sur <b>Filmer</b> et maintiens le gros bouton rond pour enregistrer.</p></div>`}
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
    $('#importer').onchange = (e) => importer(p, [...e.target.files]);
    $('#menu').onclick = () => menuProjet(p, monUid);
    $('#code') && ($('#code').onclick = async () => {
      const texte = `Rejoins « ${p.nom} » sur Instants pour ajouter tes vidéos ! Code : ${p.code}\nhttps://elradiateur.github.io/instants/`;
      try { if (navigator.share) await navigator.share({ text: texte }); else { await navigator.clipboard.writeText(p.code); toast('Code copié'); } }
      catch (_) {}
    });
    $$('.tuile').forEach(el => el.onclick = () => ficheClip(p, tous.find(c => c.id === el.dataset.id), monUid));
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
  synchro();
  sonde = setInterval(synchro, 20000);
}

function ficheClip(p, c, monUid) {
  if (!c) return;
  const moi = !c.userId || c.userId === monUid;
  const suppr = peutSupprimer(p, c, monUid);
  boite(`<div class="apercu-cadre"><video class="apercu" controls autoplay playsinline ${c.miniature ? `poster="${c.miniature}"` : ''}></video></div>
    <div class="fiche-entete">${avatar(c.auteur)}<div><b>${esc(c.auteur)}</b>
      <span>${esc(jourLong(c.debut))} à ${heureSec(c.debut)}${c.heureApprox ? ' (heure approximative)' : ''} · ${dureeTxt(c.dureeMs)}</span></div></div>
    ${c.retire ? `<p class="aide">Ce clip a été retiré du projet par quelqu'un d'autre. Ta vidéo d'origine est gardée sur ce téléphone.</p>
      <button class="bouton large" data-a="remettre">${I.remettre} Le remettre dans le projet</button>`
    : `<button class="bouton large secondaire" data-a="film">${c.horsFilm ? `${I.oeil} Remettre dans le film` : `${I.oeilBarre} Ne pas mettre dans le film`}</button>`}
    ${suppr ? `<button class="bouton large danger-doux" data-a="suppr">${I.poubelle} Supprimer${p.distant && !c.retire ? ' pour tout le monde' : ''}</button>` : ''}
    ${!suppr ? `<p class="aide petit">${I.verrou} Seul·e ${esc(c.auteur)} peut supprimer ce clip, sauf si le créateur du projet active le « montage libre ».</p>` : ''}
    ${!moi && suppr && p.distant && !c.retire ? `<p class="aide petit">Montage libre : ${esc(c.auteur)} gardera sa vidéo d'origine sur son téléphone.</p>` : ''}`, async (f, fermer) => {
    $('[data-a=film]', f) && ($('[data-a=film]', f).onclick = async () => {
      c.horsFilm = !c.horsFilm; await local.clips.ecrire(c); fermer(); rafraichir?.();
      toast(c.horsFilm ? 'Ce clip ne sera pas dans le film (sur ce téléphone)' : 'Clip remis dans le film');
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
    try {
      const blob = c.blob || await nuage.telecharger(c);
      $('video', f).src = URL.createObjectURL(blob);
    } catch (e) { toast(e.message); }
  }, 'fiche');
}

async function ajouterClip(p, { blob, mime, debut, dureeMs, heureApprox = false }) {
  const c = {
    id: local.uuid(), projetId: p.id, debut, dureeMs, mime, taille: blob.size, auteur: prenom,
    userId: await nuage.monId(), heureApprox, blob, envoye: false, chemin: null, miniature: null,
  };
  c.miniature = await miniature(blob); // avant l'envoi : les autres verront la vignette
  await local.clips.ecrire(c);
  rafraichir?.();
  if (p.distant) nuage.envoyerEnAttente(() => rafraichir?.());
  return c;
}

async function importer(p, fichiers) {
  let n = 0;
  for (const f of fichiers) {
    if (f.size > 50 * 1024 * 1024 && p.distant) { toast(`« ${f.name} » dépasse 50 Mo : raccourcis-le avant de l'importer.`, 5000); continue; }
    const dureeMs = await dureeFichier(f);
    if (!dureeMs) { toast(`« ${f.name} » n'est pas une vidéo lisible ici.`); continue; }
    const debut = (f.lastModified || Date.now()) - dureeMs; // la date du fichier ≈ fin de la prise
    await ajouterClip(p, { blob: f, mime: f.type || 'video/mp4', debut, dureeMs, heureApprox: true });
    n++;
  }
  if (n) toast(`${pluriel(n, 'vidéo')} ajoutée${n > 1 ? 's' : ''} · heure approximative ≈`);
  rafraichir?.();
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
async function toutTelecharger(projetId, surProgres) {
  const liste = (await local.clips.duProjet(projetId)).filter(c => !c.retire);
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
      <p class="consigne" id="consigne">Maintiens pour filmer</p></div>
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
    <div class="progres-lecture" id="barres"></div>
    <div class="haut lecteur-haut"><span class="qui" id="info"></span><a class="icone verre" href="#/p/${id}" aria-label="Fermer">${I.fermer}</a></div>
    <div class="attente" id="att"><span class="roue"></span><span id="att-texte">Préparation…</span></div></div>`;
  let liste;
  const rm = await reglagesMontage(id);
  try { liste = avecTransitions(ordonner((await toutTelecharger(id, (_, t) => { $('#att-texte') && ($('#att-texte').textContent = t); })).filter(c => !c.horsFilm), rm.ordre), rm.trans); }
  catch (e) { $('#att-texte').textContent = e.message; return; }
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
    $('#info').innerHTML = `${avatar(c.auteur)}<span><b>${esc(c.auteur)}</b><small>${heureTxt(c.debut)}</small></span>`;
    $$('#barres b').forEach((b, j) => b.style.width = j < i ? '100%' : '0');
    const vol = c.volume ?? 1;
    v.muted = vol === 0; v.volume = Math.min(1, vol);
    v.style.opacity = '0';
    v.src = urls[i];
    v.onplaying = () => { v.style.opacity = '1'; };
    v.onloadedmetadata = () => { if (c.coupeDebut) v.currentTime = c.coupeDebut / 1000; };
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
const dureeEff = (c) => Math.max(0, (c.coupeFin ?? c.dureeMs) - (c.coupeDebut || 0));
const volNom = (v) => (VOLUMES.reduce((a, b) => Math.abs(b.v - (v ?? 1)) < Math.abs(a.v - (v ?? 1)) ? b : a)).n;
const mixageDefaut = { mode: 'melange', volume: 0.3 };

function blocMusique(musique, mixage) {
  return `<div class="carte-musique">
      <span class="rond">${I.musique}</span>
      <div class="musique-texte"><b class="m-nom">${musique ? esc(musique.nom) : 'Aucune musique'}</b><small>${musique ? 'Gardée sur ce téléphone pour ce projet' : 'Un fichier MP3, M4A… de ton téléphone'}</small></div>
      <label class="bouton petit secondaire">${musique ? 'Changer' : 'Choisir'}<input type="file" accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.flac" class="m-fichier" hidden></label>
      ${musique ? `<button class="icone petit m-retirer" aria-label="Retirer la musique">${I.fermer}</button>` : ''}
    </div>
    <div class="m-reglages" ${musique ? '' : 'hidden'}>
      <div class="segments" data-nom="mode">
        <button data-v="melange" class="${mixage.mode !== 'remplacer' ? 'actif' : ''}">Sous les voix<small>on entend aussi les vidéos</small></button>
        <button data-v="remplacer" class="${mixage.mode === 'remplacer' ? 'actif' : ''}">Musique seule<small>coupe le son des vidéos</small></button></div>
      <label class="curseur"><span>Volume de la musique</span><input type="range" min="5" max="100" step="5" value="${Math.round(mixage.volume * 100)}" class="m-volume"><b class="m-volume-val">${Math.round(mixage.volume * 100)} %</b></label>
    </div>`;
}

// Branche les contrôles de musique d'un conteneur ; surChangement(musique, mixage) à chaque modif.
function brancherMusique(el, p, etat, surChangement) {
  const maj = () => surChangement?.(etat.musique, etat.mixage);
  const redessiner = () => {
    el.querySelector('.bloc-musique').innerHTML = blocMusique(etat.musique, etat.mixage);
    brancherMusique(el, p, etat, surChangement);
  };
  $('.m-fichier', el).onchange = async (e) => {
    const fi = e.target.files[0]; if (!fi) return;
    etat.musique = { blob: fi, nom: fi.name };
    await local.reglages.ecrire('musique:' + p.id, etat.musique);
    redessiner(); maj();
  };
  $('.m-retirer', el) && ($('.m-retirer', el).onclick = async () => {
    etat.musique = null; await local.reglages.ecrire('musique:' + p.id, null); redessiner(); maj();
  });
  const seg = $('.bloc-musique .segments', el);
  seg && seg.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('button', seg).forEach(x => x.classList.toggle('actif', x === b));
    etat.mixage.mode = b.dataset.v; await local.reglages.ecrire('mixage:' + p.id, etat.mixage); maj();
  });
  const vol = $('.m-volume', el);
  vol && (vol.oninput = async () => {
    etat.mixage.volume = vol.value / 100; $('.m-volume-val', el).textContent = `${vol.value} %`;
    await local.reglages.ecrire('mixage:' + p.id, etat.mixage); maj();
  });
}

// ---------- ordre et transitions (gardés sur ce téléphone, par projet) ----------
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
function dureeFilm(liste, trans) {
  let ms = liste.reduce((s, c) => s + dureeEff(c), 0);
  for (let i = 0; i + 1 < liste.length; i++) {
    if (typeRaccord(trans, liste[i], liste[i + 1]) === 'aucune') continue;
    ms -= Math.min(trans.duree * 1000, dureeEff(liste[i]) / 3, dureeEff(liste[i + 1]) / 3);
  }
  return Math.max(0, ms);
}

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

async function ecranMontage(id) {
  const p = await local.projets.lire(id);
  if (!p) return aller('/', true);
  const r = await reglagesMontage(id);
  let clips = ordonner((await local.clips.duProjet(id)).filter(c => !c.retire), r.ordre);
  if (!clips.length) return aller('/p/' + id, true);
  const trans = r.trans;
  const etat = { musique: await local.reglages.lire('musique:' + id, null), mixage: { ...mixageDefaut, ...(await local.reglages.lire('mixage:' + id, {})) } };
  let choisi = null;
  const garderTrans = () => local.reglages.ecrire('transitions:' + id, trans);
  const garderOrdre = () => local.reglages.ecrire('ordre:' + id, clips.map(c => c.id));

  const resume = () => {
    const dans = clips.filter(c => !c.horsFilm);
    $('#resume-montage').innerHTML = `<b>${pluriel(dans.length, 'clip')}</b> · ${dureeTxt(dureeFilm(dans, trans))} de film${etat.musique ? ` · ${I.musique}` : ''}`;
  };
  const carte = (c, i) => `<article class="clip-montage ${c.horsFilm ? 'hors' : ''} ${choisi === c.id ? 'choisi' : ''}" data-id="${c.id}">
      <div class="cm-deplacer">
        <button class="icone mini cm-monter" aria-label="Monter" ${i === 0 ? 'disabled' : ''}>${I.haut}</button>
        <span class="cm-poignee" aria-label="Glisser pour déplacer">${I.poignee}</span>
        <button class="icone mini cm-descendre" aria-label="Descendre" ${i === clips.length - 1 ? 'disabled' : ''}>${I.bas}</button>
      </div>
      <button class="cm-image" ${fondImage(c.miniature)} aria-label="Aperçu">${c.miniature ? '' : I.film}<span class="cm-lire">${I.lecture}</span><span class="cm-num">${i + 1}</span></button>
      <div class="cm-corps">
        <div class="cm-tete">${avatar(c.auteur, 'mini')}<b>${esc(c.auteur)}</b><span>${heureTxt(c.debut)} · <em class="cm-duree">${dixiemes(dureeEff(c))}</em></span>
          <label class="interrupteur petit" title="Dans le film"><input type="checkbox" class="cm-dans" ${c.horsFilm ? '' : 'checked'}><i></i></label></div>
        <div class="segments mini cm-volume">${VOLUMES.map(x => `<button data-v="${x.v}" class="${volNom(c.volume) === x.n ? 'actif' : ''}">${x.n}</button>`).join('')}</div>
        <div class="coupe" style="--d:${c.dureeMs}">
          <div class="coupe-piste"><i class="coupe-garde"></i></div>
          <input type="range" class="coupe-debut" min="0" max="${Math.round(c.dureeMs)}" step="100" value="${Math.round(c.coupeDebut || 0)}" aria-label="Début">
          <input type="range" class="coupe-fin" min="0" max="${Math.round(c.dureeMs)}" step="100" value="${Math.round(c.coupeFin ?? c.dureeMs)}" aria-label="Fin">
        </div>
        <div class="coupe-legende"><span class="cd">${dixiemes(c.coupeDebut || 0)}</span><span>${I.ciseaux} couper</span><span class="cf">${dixiemes(c.coupeFin ?? c.dureeMs)}</span></div>
      </div></article>`;
  const raccord = (a, b) => {
    const t = typeRaccord(trans, a, b), perso = !!trans.raccords[cleRaccord(a, b)];
    return `<button class="raccord ${perso ? 'perso' : ''} ${t === 'aucune' ? 'sans' : ''}" data-a="${a.id}" data-b="${b.id}">
      <i></i><span>${I.transition} ${NOMS_TRANSITIONS[t]}</span><i></i></button>`;
  };
  const blocTransitions = () => `
      <div class="choix-transitions">${Object.entries(NOMS_TRANSITIONS).map(([k, n]) =>
        `<button class="vignette-transition ${k === trans.type ? 'actif' : ''}" data-t="${k}"><i class="tr-${k}"></i>${n}</button>`).join('')}</div>
      <div class="segments" id="duree-trans" ${trans.type === 'aucune' && !Object.keys(trans.raccords).length ? 'hidden' : ''}>${DUREES_TRANSITION.map(x =>
        `<button data-v="${x.v}" class="${Math.abs(trans.duree - x.v) < 0.01 ? 'actif' : ''}">${x.n}<small>${String(x.v).replace('.', ',')} s</small></button>`).join('')}</div>`;

  app.innerHTML = `<header class="barre"><a class="icone" href="#/p/${id}" aria-label="Retour">${I.retour}</a>
      <div class="titre">Montage<small>${esc(p.nom)}</small></div>
      <button class="bouton petit" id="creer">${I.film} Film</button></header>
    <main class="montage">
      <div class="apercu-montage"><video id="mv" playsinline></video><div class="mv-info" id="mv-info">Touche une vignette pour l'aperçu</div></div>
      <div class="resume-montage" id="resume-montage"></div>
      <div class="tous">
        <span>Tous les clips :</span>
        <button class="puce" data-tous="son">Son normal</button>
        <button class="puce" data-tous="muet">Muets</button>
        <button class="puce" data-tous="garder">Tout garder</button>
        <button class="puce" data-tous="couper">Sans coupe</button>
      </div>
      <h2 class="section">${I.transition} Transitions <small>entre les clips</small></h2>
      <div id="bloc-transitions">${blocTransitions()}</div>
      <h2 class="section">${I.musique} Musique</h2>
      <div class="bloc-musique">${blocMusique(etat.musique, etat.mixage)}</div>
      <div class="entete-clips"><h2 class="section">Clips <small id="type-ordre"></small></h2>
        <button class="puce" id="ordre-prise" hidden>${I.remettre} Ordre de prise</button></div>
      <div class="liste-montage" id="liste"></div>
      <p class="aide petit">Glisse un clip par sa poignée (ou avec les flèches) pour changer l'ordre ; touche un raccord pour choisir sa transition. Ces réglages sont gardés sur ce téléphone : chacun peut faire son propre film avec les mêmes clips.</p>
    </main>`;
  brancherMusique(app, p, etat, resume);

  const v = $('#mv');
  let finApercu = null;
  v.ontimeupdate = () => { if (finApercu != null && v.currentTime >= finApercu) { v.pause(); finApercu = null; } };
  const apercu = async (c, depuis = 'debut') => {
    choisi = c.id;
    $$('.clip-montage').forEach(el => el.classList.toggle('choisi', el.dataset.id === c.id));
    $('#mv-info').innerHTML = `${avatar(c.auteur, 'mini')} ${esc(c.auteur)} · ${heureTxt(c.debut)} · son ${volNom(c.volume).toLowerCase()}`;
    try {
      const blob = c.blob || await nuage.telecharger(c);
      if (v.dataset.id !== c.id) { v.src = URL.createObjectURL(blob); v.dataset.id = c.id; await new Promise(r => { v.onloadedmetadata = r; setTimeout(r, 1500); }); }
      const vol = c.volume ?? 1;
      v.muted = vol === 0; v.volume = Math.min(1, vol);
      const d = (c.coupeDebut || 0) / 1000, fi = (c.coupeFin ?? c.dureeMs) / 1000;
      v.currentTime = depuis === 'fin' ? Math.max(d, fi - 1) : d;
      finApercu = fi;
      v.play().catch(() => {});
    } catch (e) { toast(e.message); }
  };
  const enregistrer = (c) => local.clips.ecrire(c);

  const deplacer = async (c, vers) => {
    const i = clips.indexOf(c), j = Math.max(0, Math.min(clips.length - 1, vers));
    if (i === j) return;
    clips.splice(i, 1); clips.splice(j, 0, c);
    await garderOrdre(); dessinerListe();
  };

  // Glisser-déposer par la poignée (doigt ou souris).
  const glisser = (el, c, e) => {
    e.preventDefault();
    const liste = $('#liste');
    liste.classList.add('tri'); el.classList.add('glisse');
    const y0 = e.clientY; let dy = 0;
    const bouge = (ev) => {
      dy = ev.clientY - y0;
      el.style.transform = `translateY(${dy}px)`;
      const autres = $$('.clip-montage', liste).filter(x => x !== el);
      const milieu = el.getBoundingClientRect().top + el.offsetHeight / 2;
      const apres = autres.find(x => { const r = x.getBoundingClientRect(); return milieu < r.top + r.height / 2; });
      const avantMoi = el.nextElementSibling;
      if ((apres || null) !== avantMoi) {
        const top0 = el.getBoundingClientRect().top;
        liste.insertBefore(el, apres || null);
        const decal = el.getBoundingClientRect().top - top0;
        dy -= decal; // l'élément a bougé dans la liste : on corrige le décalage du doigt
        el.style.transform = `translateY(${dy}px)`;
        y0Corr += decal;
      }
      if (ev.clientY < 80) scrollBy(0, -12); else if (ev.clientY > innerHeight - 80) scrollBy(0, 12);
    };
    let y0Corr = 0;
    const bouge2 = (ev) => bouge({ clientY: ev.clientY - y0Corr });
    const fin = async () => {
      removeEventListener('pointermove', bouge2); removeEventListener('pointerup', fin); removeEventListener('pointercancel', fin);
      const ids = $$('.clip-montage', liste).map(x => x.dataset.id);
      clips = ids.map(x => clips.find(c => c.id === x));
      await garderOrdre(); dessinerListe();
    };
    addEventListener('pointermove', bouge2); addEventListener('pointerup', fin); addEventListener('pointercancel', fin);
  };

  const brancherCarte = (el) => {
    const c = clips.find(x => x.id === el.dataset.id);
    $('.cm-image', el).onclick = () => apercu(c);
    $('.cm-monter', el).onclick = () => deplacer(c, clips.indexOf(c) - 1);
    $('.cm-descendre', el).onclick = () => deplacer(c, clips.indexOf(c) + 1);
    $('.cm-poignee', el).addEventListener('pointerdown', (e) => glisser(el, c, e));
    $('.cm-dans', el).onchange = (e) => { c.horsFilm = !e.target.checked; el.classList.toggle('hors', c.horsFilm); enregistrer(c); resume(); };
    $('.cm-volume', el).addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      $$('button', e.currentTarget).forEach(x => x.classList.toggle('actif', x === b));
      c.volume = Number(b.dataset.v); enregistrer(c);
      if (choisi === c.id) { v.muted = c.volume === 0; v.volume = Math.min(1, c.volume); }
    });
    const deb = $('.coupe-debut', el), fin = $('.coupe-fin', el), garde = $('.coupe-garde', el);
    const peindre = () => {
      const a = Number(deb.value), b = Number(fin.value), D = c.dureeMs || 1;
      garde.style.left = `${a / D * 100}%`; garde.style.right = `${100 - b / D * 100}%`;
      $('.cd', el).textContent = dixiemes(a); $('.cf', el).textContent = dixiemes(b);
      $('.cm-duree', el).textContent = dixiemes(b - a);
    };
    const changer = (quoi) => {
      let a = Number(deb.value), b = Number(fin.value);
      if (b - a < 300) { if (quoi === 'debut') a = b - 300; else b = a + 300; }
      a = Math.max(0, a); b = Math.min(c.dureeMs, b);
      deb.value = a; fin.value = b;
      c.coupeDebut = a > 50 ? a : 0;
      c.coupeFin = b < c.dureeMs - 50 ? b : null;
      peindre(); resume();
    };
    deb.oninput = () => changer('debut');
    fin.oninput = () => changer('fin');
    deb.onchange = () => { enregistrer(c); apercu(c, 'debut'); };
    fin.onchange = () => { enregistrer(c); apercu(c, 'fin'); };
    peindre();
  };

  function dessinerListe() {
    const liste = $('#liste');
    liste.classList.remove('tri');
    liste.innerHTML = clips.map((c, i) => (i ? raccord(clips[i - 1], c) : '') + carte(c, i)).join('');
    $$('.clip-montage', liste).forEach(brancherCarte);
    $$('.raccord', liste).forEach(b => b.onclick = async () => {
      const a = clips.find(c => c.id === b.dataset.a), z = clips.find(c => c.id === b.dataset.b);
      const k = cleRaccord(a, z);
      const t = await choisirTransition(`Entre le clip ${clips.indexOf(a) + 1} et le clip ${clips.indexOf(z) + 1}`, trans.raccords[k] || null, trans.type);
      if (!t) return;
      if (t === 'defaut') delete trans.raccords[k]; else trans.raccords[k] = t;
      await garderTrans(); dessinerListe(); dessinerTransitions();
    });
    const perso = ordrePerso(clips);
    $('#type-ordre').textContent = perso ? "dans l'ordre choisi" : "dans l'ordre de prise";
    $('#ordre-prise').hidden = !perso;
    resume();
  }
  function dessinerTransitions() {
    $('#bloc-transitions').innerHTML = blocTransitions();
    $$('#bloc-transitions .vignette-transition').forEach(b => b.onclick = async () => {
      trans.type = b.dataset.t;
      await garderTrans(); dessinerTransitions(); dessinerListe();
    });
    $$('#duree-trans button').forEach(b => b.onclick = async () => {
      trans.duree = Number(b.dataset.v); await garderTrans(); dessinerTransitions(); resume();
    });
  }
  dessinerListe();
  dessinerTransitions();

  $('#ordre-prise').onclick = async () => {
    clips.sort((a, b) => a.debut - b.debut);
    await local.reglages.ecrire('ordre:' + id, null); dessinerListe(); toast("Clips remis dans l'ordre de prise");
  };
  $$('[data-tous]').forEach(b => b.onclick = async () => {
    for (const c of clips) {
      if (b.dataset.tous === 'son') c.volume = 1;
      if (b.dataset.tous === 'muet') c.volume = 0;
      if (b.dataset.tous === 'garder') c.horsFilm = false;
      if (b.dataset.tous === 'couper') { c.coupeDebut = 0; c.coupeFin = null; }
      await enregistrer(c);
    }
    ecranMontage(id);
  });
  $('#creer').onclick = () => creerFilm(p);
}

async function creerFilm(p) {
  const tous = (await local.clips.duProjet(p.id)).filter(c => !c.retire);
  const rm = await reglagesMontage(p.id);
  const trans = rm.trans;
  const dansFilm = ordonner(tous.filter(c => !c.horsFilm), rm.ordre);
  if (!dansFilm.length) return toast('Aucun clip dans le film.');
  const etat = { musique: await local.reglages.lire('musique:' + p.id, null), mixage: { ...mixageDefaut, ...(await local.reglages.lire('mixage:' + p.id, {})) } };
  const reglages = dansFilm.filter(c => (c.volume ?? 1) !== 1 || c.coupeDebut || c.coupeFin != null).length;
  const choix = await new Promise((ok) => {
    boite(`<h2>Créer le film</h2>
      <p class="aide" id="resume-film">${pluriel(dansFilm.length, 'clip')}, ${ordrePerso(dansFilm) ? "dans l'ordre choisi" : "dans l'ordre où ils ont été pris"} · <span class="duree-film">${dureeTxt(dureeFilm(dansFilm, trans))}</span>${tous.length > dansFilm.length ? ` · ${tous.length - dansFilm.length} mis de côté` : ''}${reglages ? ` · ${pluriel(reglages, 'clip')} retouché${reglages > 1 ? 's' : ''}` : ''}</p>
      <a class="lien-montage" href="#/p/${p.id}/montage">${I.ciseaux}<span><b>Montage avancé</b><small>ordre, transitions, son de chaque clip, coupes</small></span>${I.retour}</a>
      <div class="etiquette">Transitions</div>
      <div class="segments" data-nom="transition">${[...new Set(['aucune', 'fondu', 'noir', 'hasard', trans.type])].map(k =>
        `<button data-v="${k}" class="${k === trans.type ? 'actif' : ''}">${k === 'noir' ? 'Noir' : NOMS_TRANSITIONS[k]}</button>`).join('')}</div>
      <div class="etiquette">Format</div>
      <div class="segments" data-nom="format">
        <button data-v="vertical" class="actif"><span class="forme v"></span>Vertical<small>téléphone, stories</small></button>
        <button data-v="horizontal"><span class="forme h"></span>Horizontal<small>télé, ordinateur</small></button></div>
      <div class="etiquette">Qualité</div>
      <div class="segments" data-nom="qualite">
        <button data-v="normale" class="actif">HD<small>plus beau</small></button>
        <button data-v="rapide">Rapide<small>plus léger</small></button></div>
      <div class="etiquette">Musique</div>
      <div class="bloc-musique">${blocMusique(etat.musique, etat.mixage)}</div>
      <p class="aide petit">Spotify, Deezer et Apple Music ne laissent pas utiliser leurs morceaux dans une vidéo : prends un fichier audio téléchargé (par exemple de la musique libre de droits).</p>
      <div class="rangee"><button class="bouton discret" data-a="non">Annuler</button><button class="bouton" data-a="oui">${I.film} Créer</button></div>`, (f, fe) => {
      $$('.segments[data-nom=format], .segments[data-nom=qualite]', f).forEach(s => s.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        $$('button', s).forEach(x => x.classList.toggle('actif', x === b));
      }));
      brancherMusique(f, p, etat);
      $('.segments[data-nom=transition]', f).addEventListener('click', async (e) => {
        const b = e.target.closest('button'); if (!b) return;
        $$('.segments[data-nom=transition] button', f).forEach(x => x.classList.toggle('actif', x === b));
        trans.type = b.dataset.v; await local.reglages.ecrire('transitions:' + p.id, trans);
        $('.duree-film', f).textContent = dureeTxt(dureeFilm(dansFilm, trans));
      });
      const val = (nom) => $(`.segments[data-nom=${nom}] .actif`, f).dataset.v;
      $('.lien-montage', f).onclick = () => { fe(); ok(null); };
      $('[data-a=non]', f).onclick = () => { fe(); ok(null); };
      $('[data-a=oui]', f).onclick = () => { fe(); ok({ format: val('format'), qualite: val('qualite') }); };
    });
  });
  if (!choix) return;
  let barre, texte;
  const fermerProgres = boite(`<div class="montage-encours"><span class="roue grande"></span><h2>Montage en cours</h2>
    <div class="jauge"><b></b></div><p class="aide" id="etape">…</p>
    <p class="aide petit">Garde l'appli ouverte, ça peut prendre quelques minutes.</p></div>`, (f) => { barre = $('.jauge b', f); texte = $('#etape', f); });
  const progres = (x, t) => { barre.style.width = `${Math.round(x * 100)}%`; texte.textContent = `${t} — ${Math.round(x * 100)} %`; };
  try {
    const liste = avecTransitions(ordonner((await toutTelecharger(p.id, (x, t) => progres(x * 0.1, t))).filter(c => !c.horsFilm), rm.ordre), trans);
    const { monter } = await import('./montage.js');
    const film = await monter(liste, { ...choix, musique: etat.musique || null, modeMusique: etat.mixage.mode, volumeMusique: etat.mixage.volume, dureeTransition: trans.duree, progres: (x, t) => progres(0.1 + x * 0.9, t) });
    fermerProgres();
    const nom = `${p.nom.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'film'}.mp4`;
    garderDansDocuments(film, nom);
    boite(`<h2>Le film est prêt</h2><div class="apercu-cadre"><video class="apercu" controls playsinline src="${URL.createObjectURL(film)}"></video></div>
      <p class="aide">${esc(nom)} · ${tailleTxt(film.size)}</p>
      <button class="bouton large" data-a="partager">${I.partager} Enregistrer / envoyer</button>`, (f) => {
      $('[data-a=partager]', f).onclick = () => partager([{ blob: film, nom }], p.nom).catch(e => toast(e.message));
    }, 'fiche');
  } catch (e) { fermerProgres(); toast('Montage impossible : ' + e.message, 6000); console.error(e); }
}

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
      <h2 class="section">Application</h2>
      <div class="option-ligne"><div><b>Version ${VERSION}</b><span>${natif ? 'Appli Android' : 'Version web (iPhone, ordinateur)'}</span></div>
        <button class="bouton petit secondaire" id="maj">Vérifier</button></div>
      <p class="aide petit">Les vidéos restent aussi sur ce téléphone. Pense à « Sauvegarder toutes les vidéos d'origine » (menu ⋯ d'un projet) de temps en temps : l'espace en ligne gratuit est limité à 1 Go.</p>
    </main>`;
  $('#maj').onclick = () => verifierMiseAJour(true);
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
async function mettreAJour() {
  if (natif) { location.href = APK; return; } // ouvre le navigateur, qui télécharge le nouvel APK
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
  document.addEventListener('visibilitychange', () => { if (!document.hidden) verifierMiseAJour(); });
})();
