-- Club: gli organizzatori dei circuiti. Si riusa la tabella «clubs» dei vecchi circoli (vuota):
-- ora un club ha un indirizzo (slug), una descrizione, i suoi circuiti e i suoi amministratori.
alter table public.clubs
  add column if not exists slug text unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  add column if not exists description text check (description is null or char_length(description) <= 500),
  add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.clubs alter column slug set not null;

-- Ogni circuito appartiene (al più) a un club.
alter table public.championships add column if not exists club_id uuid references public.clubs(id) on delete set null;
create index if not exists championships_club_idx on public.championships (club_id);

-- Amministratori di un club: gestiscono tutti i suoi circuiti (anche quelli creati dopo).
create table public.club_admins (
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (club_id, user_id)
);
alter table public.club_admins enable row level security;
revoke all on public.club_admins from anon, authenticated;
grant select on public.club_admins to authenticated;
create policy "club admins owner or self read" on public.club_admins for select using (private.is_owner() or user_id = auth.uid());

-- I poteri sui circuiti restano dove sono sempre stati (championship_admins), così tutti i controlli
-- esistenti valgono anche per i club: le righe che vengono da un club si riconoscono da from_club
-- e si aggiungono o tolgono da sole. Le assegnazioni fatte a mano (from_club vuoto) non si toccano.
alter table public.championship_admins add column if not exists from_club uuid references public.clubs(id) on delete cascade;

create or replace function private.sync_club_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.championship_admins (championship_id, user_id, from_club)
      select c.id, new.user_id, new.club_id from public.championships c where c.club_id = new.club_id
      on conflict (championship_id, user_id) do nothing;
    return new;
  end if;
  delete from public.championship_admins where from_club = old.club_id and user_id = old.user_id;
  return old;
end $$;
create trigger club_admins_sync after insert or delete on public.club_admins
  for each row execute function private.sync_club_admin();

create or replace function private.sync_championship_club()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.club_id is not distinct from new.club_id then return new; end if;
  if tg_op = 'UPDATE' and old.club_id is not null then
    delete from public.championship_admins where championship_id = new.id and from_club = old.club_id;
  end if;
  if new.club_id is not null then
    insert into public.championship_admins (championship_id, user_id, from_club)
      select new.id, ca.user_id, new.club_id from public.club_admins ca where ca.club_id = new.club_id
      on conflict (championship_id, user_id) do nothing;
  end if;
  return new;
end $$;
create trigger championships_club_sync after insert or update of club_id on public.championships
  for each row execute function private.sync_championship_club();

-- Amministratore (del sito) e amministratore di quel club.
create or replace function private.is_club_admin(cid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_admins ca join public.admins a on a.user_id = ca.user_id
                  where ca.club_id = cid and ca.user_id = auth.uid());
$$;
revoke all on function private.is_club_admin(uuid) from public;
grant execute on function private.is_club_admin(uuid) to authenticated;

-- Gli amministratori di un club possono creare circuiti dentro il proprio club.
create policy "club admin insert" on public.championships for insert
  with check (club_id is not null and private.is_club_admin(club_id));

-- Spostare un circuito da un club all'altro lo decide solo il proprietario.
create or replace function private.guard_championship_club()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') and new.club_id is distinct from old.club_id and not private.is_owner() then
    raise exception 'SOLO_PROPRIETARIO';
  end if;
  return new;
end $$;
create trigger guard_championship_club before update on public.championships
  for each row execute function private.guard_championship_club();
