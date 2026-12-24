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
