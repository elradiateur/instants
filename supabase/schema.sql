-- Instants : à coller une seule fois dans Supabase > SQL Editor > New query > Run.
-- Prérequis : Authentication > Sign In / Providers > « Allow anonymous sign-ins » activé.

create table if not exists public.projets (
  id uuid primary key default gen_random_uuid(),
  nom text not null check (char_length(nom) between 1 and 80),
  code text not null unique,
  cree_par uuid not null default auth.uid(),
  cree_le timestamptz not null default now()
);

create table if not exists public.membres (
  projet_id uuid not null references public.projets(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  prenom text not null check (char_length(prenom) between 1 and 40),
  rejoint_le timestamptz not null default now(),
  primary key (projet_id, user_id)
);

create table if not exists public.clips (
  id uuid primary key,
  projet_id uuid not null references public.projets(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  auteur text not null,
  debut timestamptz not null,           -- heure de début de prise (UTC, corrigée sur l'horloge du serveur)
  duree_ms integer not null check (duree_ms >= 0),
  chemin text not null,                 -- chemin dans le bucket « clips »
  mime text not null,
  taille bigint not null,
  heure_approx boolean not null default false,  -- true pour un clip importé depuis la galerie
  cree_le timestamptz not null default now()
);
create index if not exists clips_projet_debut on public.clips (projet_id, debut);

-- Droits de base (les règles RLS ci-dessous filtrent ensuite ligne par ligne)
grant usage on schema public to authenticated;
grant select, update on public.projets to authenticated;
grant select, update, delete on public.membres to authenticated;
grant select, insert, delete on public.clips to authenticated;

alter table public.projets enable row level security;
alter table public.membres enable row level security;
alter table public.clips enable row level security;

create or replace function public.est_membre(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from membres where projet_id = p and user_id = auth.uid());
$$;

drop policy if exists "voir ses projets" on public.projets;
create policy "voir ses projets" on public.projets for select using (public.est_membre(id));
drop policy if exists "renommer son projet" on public.projets;
create policy "renommer son projet" on public.projets for update using (cree_par = auth.uid());

drop policy if exists "voir les membres" on public.membres;
create policy "voir les membres" on public.membres for select using (public.est_membre(projet_id));
drop policy if exists "changer son prénom" on public.membres;
create policy "changer son prénom" on public.membres for update using (user_id = auth.uid());
drop policy if exists "quitter un projet" on public.membres;
create policy "quitter un projet" on public.membres for delete using (user_id = auth.uid());

drop policy if exists "voir les clips" on public.clips;
create policy "voir les clips" on public.clips for select using (public.est_membre(projet_id));
drop policy if exists "ajouter ses clips" on public.clips;
create policy "ajouter ses clips" on public.clips for insert
  with check (user_id = auth.uid() and public.est_membre(projet_id));
drop policy if exists "supprimer ses clips" on public.clips;
create policy "supprimer ses clips" on public.clips for delete using (user_id = auth.uid());

-- Heure du serveur : sert à corriger les horloges des téléphones pour trier les clips.
create or replace function public.heure_serveur() returns timestamptz
language sql stable as $$ select now(); $$;

create or replace function public.creer_projet(p_nom text, p_prenom text)
returns public.projets language plpgsql security definer set search_path = public as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  c text; i int; p projets;
begin
  if auth.uid() is null then raise exception 'non connecté'; end if;
  loop
    c := '';
    for i in 1..6 loop c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    exit when not exists (select 1 from projets where code = c);
  end loop;
  insert into projets (nom, code, cree_par) values (trim(p_nom), c, auth.uid()) returning * into p;
  insert into membres (projet_id, user_id, prenom) values (p.id, auth.uid(), trim(p_prenom));
  return p;
end; $$;

create or replace function public.rejoindre_projet(p_code text, p_prenom text)
returns public.projets language plpgsql security definer set search_path = public as $$
declare p projets;
begin
  if auth.uid() is null then raise exception 'non connecté'; end if;
  select * into p from projets where code = upper(trim(p_code));
  if not found then raise exception 'code inconnu'; end if;
  insert into membres (projet_id, user_id, prenom) values (p.id, auth.uid(), trim(p_prenom))
    on conflict (projet_id, user_id) do update set prenom = excluded.prenom;
  return p;
end; $$;

grant execute on function public.creer_projet(text, text), public.rejoindre_projet(text, text),
  public.heure_serveur(), public.est_membre(uuid) to authenticated;

-- Stockage des vidéos : bucket privé, un dossier par projet, 50 Mo max par clip.
insert into storage.buckets (id, name, public, file_size_limit)
values ('clips', 'clips', false, 52428800)
on conflict (id) do update set file_size_limit = excluded.file_size_limit, public = false;

drop policy if exists "lire les vidéos du projet" on storage.objects;
create policy "lire les vidéos du projet" on storage.objects for select
  using (bucket_id = 'clips' and public.est_membre(((storage.foldername(name))[1])::uuid));
drop policy if exists "envoyer ses vidéos" on storage.objects;
create policy "envoyer ses vidéos" on storage.objects for insert
  with check (bucket_id = 'clips' and public.est_membre(((storage.foldername(name))[1])::uuid));
drop policy if exists "supprimer ses vidéos" on storage.objects;
create policy "supprimer ses vidéos" on storage.objects for delete
  using (bucket_id = 'clips' and owner_id = auth.uid()::text);

-- Instants 1.2 : montage libre (suppression partagée) + miniatures partagées.
-- Sans danger pour les appareils encore en 1.1 (colonnes ajoutées seulement).

alter table public.projets add column if not exists montage_libre boolean not null default false;
alter table public.clips add column if not exists miniature text check (miniature is null or char_length(miniature) < 60000);

-- Le créateur du projet a-t-il autorisé tout le monde à supprimer les clips ?
create or replace function public.montage_libre(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select montage_libre from projets where id = p), false);
$$;
grant execute on function public.montage_libre(uuid) to authenticated;

drop policy if exists "supprimer ses clips" on public.clips;
drop policy if exists "supprimer des clips" on public.clips;
create policy "supprimer des clips" on public.clips for delete using (
  user_id = auth.uid() or (public.est_membre(projet_id) and public.montage_libre(projet_id)));

drop policy if exists "supprimer ses vidéos" on storage.objects;
drop policy if exists "supprimer des vidéos" on storage.objects;
create policy "supprimer des vidéos" on storage.objects for delete using (
  bucket_id = 'clips' and (owner_id = auth.uid()::text or (
    public.est_membre(((storage.foldername(name))[1])::uuid)
    and public.montage_libre(((storage.foldername(name))[1])::uuid))));

-- Seul le créateur peut changer le nom ou le réglage (le code d'invitation, lui, ne bouge pas).
drop policy if exists "renommer son projet" on public.projets;
create policy "renommer son projet" on public.projets for update
  using (cree_par = auth.uid()) with check (cree_par = auth.uid());
revoke update on public.projets from authenticated;
grant update (nom, montage_libre) on public.projets to authenticated;
-- Instants 1.6 : corriger l'heure de prise d'un clip (la sienne, ou toutes en « montage libre »).
-- Seules les colonnes de l'heure peuvent changer ; rien d'autre d'un clip n'est modifiable.

revoke update on public.clips from authenticated;
grant update (debut, heure_approx) on public.clips to authenticated;

drop policy if exists "corriger l'heure des clips" on public.clips;
create policy "corriger l'heure des clips" on public.clips for update
  using (user_id = auth.uid() or (public.est_membre(projet_id) and public.montage_libre(projet_id)))
  with check (user_id = auth.uid() or (public.est_membre(projet_id) and public.montage_libre(projet_id)));
-- Instants 1.17 : montage partagé. Chaque réglage du montage (coupes, son, vitesse, rotation, zoom, ordre,
-- transitions, musique…) est une ligne « clé → valeur » du projet, que tous les membres voient et peuvent changer.
-- Sans danger pour les appareils encore en 1.16 (nouvelle table seulement).

create table if not exists public.montage (
  projet_id uuid not null references public.projets(id) on delete cascade,
  cle text not null check (char_length(cle) between 1 and 120),
  valeur jsonb check (valeur is null or octet_length(valeur::text) < 20000),
  modifie_le timestamptz not null default now(),
  modifie_par uuid not null default auth.uid(),
  primary key (projet_id, cle)
);
create index if not exists montage_projet_date on public.montage (projet_id, modifie_le);

-- L'heure et l'auteur sont mis par le serveur (le téléphone ne peut pas les inventer).
create or replace function public.montage_horodater() returns trigger
language plpgsql set search_path = public as $$
begin
  new.modifie_le := clock_timestamp();
  new.modifie_par := auth.uid();
  return new;
end; $$;
drop trigger if exists montage_horodater on public.montage;
create trigger montage_horodater before insert or update on public.montage
  for each row execute function public.montage_horodater();

grant select, insert, update on public.montage to authenticated;
alter table public.montage enable row level security;

drop policy if exists "voir le montage" on public.montage;
create policy "voir le montage" on public.montage for select using (public.est_membre(projet_id));
drop policy if exists "ajouter au montage" on public.montage;
create policy "ajouter au montage" on public.montage for insert with check (public.est_membre(projet_id));
drop policy if exists "changer le montage" on public.montage;
create policy "changer le montage" on public.montage for update
  using (public.est_membre(projet_id)) with check (public.est_membre(projet_id));

-- Instants 1.18 : vignettes manquantes. Les iPhone n'arrivaient pas à fabriquer la petite image de leurs
-- clips : n'importe quel membre du projet qui a la vidéo peut maintenant la remplir, une seule fois
-- (seulement si elle est vide, et seulement une image JPEG de taille raisonnable).
create or replace function public.poser_miniature(clip uuid, image text) returns boolean
language sql security definer set search_path = public as $$
  with m as (
    update public.clips set miniature = image
    where id = clip and miniature is null
      and char_length(image) < 60000 and image like 'data:image/jpeg;base64,%'
      and public.est_membre(projet_id)
    returning 1)
  select exists (select 1 from m);
$$;
revoke all on function public.poser_miniature(uuid, text) from public, anon;
grant execute on function public.poser_miniature(uuid, text) to authenticated;
