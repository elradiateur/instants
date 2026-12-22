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
