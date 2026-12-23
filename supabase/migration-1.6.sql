-- Instants 1.6 : corriger l'heure de prise d'un clip (la sienne, ou toutes en « montage libre »).
-- Seules les colonnes de l'heure peuvent changer ; rien d'autre d'un clip n'est modifiable.

revoke update on public.clips from authenticated;
grant update (debut, heure_approx) on public.clips to authenticated;

drop policy if exists "corriger l'heure des clips" on public.clips;
create policy "corriger l'heure des clips" on public.clips for update
  using (user_id = auth.uid() or (public.est_membre(projet_id) and public.montage_libre(projet_id)))
  with check (user_id = auth.uid() or (public.est_membre(projet_id) and public.montage_libre(projet_id)));
