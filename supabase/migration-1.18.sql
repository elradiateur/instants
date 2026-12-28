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
