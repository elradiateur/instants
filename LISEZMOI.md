# Instants — filmer à plusieurs, monter les souvenirs

Chacun filme avec son téléphone (maintenir le bouton rond = un clip). Tous les clips d'un
projet partagé se rangent par **heure de début de prise** (horloges corrigées sur celle du
serveur), puis « Créer le film » les colle en une seule vidéo MP4.

- **Android** : APK (Capacitor), dossier `android/`.
- **iPhone** : la même appli ouverte dans Safari depuis un lien HTTPS, puis
  Partager → « Sur l'écran d'accueil ».
- **Partage** : Supabase (offre gratuite).

## Partage

Déjà configuré (projet Supabase « spark killer », voir `src/config.js`). Test à deux membres : `node tools/test-partage.mjs`.

### Refaire la configuration sur un autre projet Supabase

1. Créer un compte sur https://supabase.com puis un projet (région Europe, mot de passe au choix).
2. Authentication → Sign In / Providers → activer **Allow anonymous sign-ins**.
3. SQL Editor → New query → coller tout `supabase/schema.sql` → Run.
4. Project Settings → API : copier **Project URL** et la clé **anon / publishable**
   (jamais la clé `service_role` / secret) dans `src/config.js`.

Limites de l'offre gratuite : 1 Go de vidéos en tout, 50 Mo par clip (l'appli coupe à
1 min), projet mis en pause après 1 semaine sans activité (on le relance depuis le site).
Les vidéos restent aussi sur chaque téléphone ; « ⋯ → Sauvegarder tous les clips » pour
en garder une copie ailleurs.

## Développer

```
npm install
npm run dev          # http://localhost:5190
npm run build        # dossier dist/ (à héberger en HTTPS pour l'iPhone)
npm run android      # build + copie dans le projet Android
```

## Limites connues

- Le montage se fait sur le téléphone (ffmpeg.wasm) : plus lent qu'une appli native, garder l'appli ouverte.
- Identité anonyme liée au téléphone : après réinstallation de l'appli, il faut rejoindre à nouveau chaque projet avec son code (les clips envoyés restent en ligne).
- Clips importés depuis la galerie : heure approximative (≈), tirée de la date du fichier.
