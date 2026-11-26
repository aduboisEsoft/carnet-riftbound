-- Carnet Riftbound : schéma Supabase.
-- À exécuter une fois dans Supabase → SQL Editor → New query → Run. Ré-exécutable sans risque.

-- Une ligne par entrée du carnet (partie, leçon, compétence du moment), par utilisateur.
create table if not exists public.entries (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text        not null check (kind in ('games', 'lessons', 'focus')),
  id         text        not null check (char_length(id) between 1 and 64),
  data       jsonb       not null check (pg_column_size(data) < 20000),
  updated_at bigint      not null,               -- horodatage client (ms) : le plus récent gagne
  synced_at  timestamptz not null default now(), -- horodatage serveur : sert à la synchro incrémentale
  primary key (user_id, kind, id)
);
create index if not exists entries_user_synced on public.entries (user_id, synced_at);

-- Chaque utilisateur ne voit et ne modifie que ses propres lignes.
alter table public.entries enable row level security;
drop policy if exists "entries: propriétaire" on public.entries;
create policy "entries: propriétaire" on public.entries
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on public.entries from anon;
grant select, insert, update, delete on public.entries to authenticated;

-- Envoi groupé : n'écrase une ligne que si la version envoyée est plus récente.
create or replace function public.push_entries(rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'non connecté'; end if;
  if jsonb_typeof(rows) <> 'array' or jsonb_array_length(rows) > 500 then raise exception 'lot invalide'; end if;
  insert into public.entries (user_id, kind, id, data, updated_at)
  select auth.uid(), r->>'kind', r->>'id', r->'data', (r->>'updated_at')::bigint
  from jsonb_array_elements(rows) as r
  on conflict (user_id, kind, id) do update
    set data = excluded.data, updated_at = excluded.updated_at, synced_at = now()
    where entries.updated_at < excluded.updated_at;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.push_entries(jsonb) from public, anon;
grant execute on function public.push_entries(jsonb) to authenticated;

-- Suppression du compte par l'utilisateur lui-même : efface le compte, ses connexions et (en cascade) tout son carnet.
-- security definer : nécessaire pour toucher auth.users, mais ne supprime jamais que l'utilisateur appelant.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'non connecté'; end if;
  delete from public.entries where user_id = me;
  delete from auth.users where id = me;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
