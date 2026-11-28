-- Club creati dagli utenti: chi crea invita almeno due amici; il club resta «in attesa» (visibile solo
-- a chi l'ha creato e agli invitati) finché due accettano, poi si attiva e chi l'ha creato ne diventa
-- amministratore. Il proprietario del sito può sospenderlo. Le scritture passano dal server.
alter table public.clubs
  add column if not exists status text not null default 'active' check (status in ('pending', 'active', 'suspended')),
  add column if not exists invite_token uuid not null default gen_random_uuid(),
  add column if not exists activated_at timestamptz;
update public.clubs set activated_at = coalesce(activated_at, created_at) where status = 'active';

-- Membri del club: chi l'ha fondato, gli amici invitati (finché non accettano) e chi entra con il link.
create table public.club_members (
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'member' check (status in ('invited', 'member')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (club_id, user_id)
);
create index club_members_user_idx on public.club_members (user_id);
alter table public.club_members enable row level security;
revoke all on public.club_members from anon, authenticated;
grant select on public.club_members to authenticated;
create policy "club members self read" on public.club_members for select using (user_id = auth.uid() or private.is_owner());

-- Un club in attesa o sospeso non si vede: solo il proprietario del sito, chi l'ha creato e i suoi membri o invitati.
drop policy if exists "clubs read" on public.clubs;
create policy "clubs read" on public.clubs for select using (
  status = 'active' or private.is_owner() or created_by = auth.uid()
  or exists (select 1 from public.club_members m where m.club_id = clubs.id and m.user_id = auth.uid()));
-- Il codice d'invito non si legge con la chiave pubblica: lo mostra il server a chi può invitare.
revoke select on public.clubs from anon, authenticated;
grant select (id, name, slug, description, city, status, created_at, created_by, activated_at) on public.clubs to anon, authenticated;

-- I poteri di un amministratore di club valgono solo se il club è attivo (sospeso o in attesa: niente nuovi circuiti).
create or replace function private.is_club_admin(cid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_admins ca
                   join public.admins a on a.user_id = ca.user_id
                   join public.clubs c on c.id = ca.club_id
                  where ca.club_id = cid and ca.user_id = auth.uid() and c.status = 'active');
$$;
