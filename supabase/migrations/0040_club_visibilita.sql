-- La regola di lettura dei club guardava direttamente club_members, che i visitatori senza accesso non possono
-- leggere: la verifica passa da una funzione che lo fa per loro (vede solo se chi chiede è membro o invitato).
create or replace function private.is_club_member(cid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_members m where m.club_id = cid and m.user_id = auth.uid());
$$;
revoke all on function private.is_club_member(uuid) from public;
grant execute on function private.is_club_member(uuid) to anon, authenticated;

drop policy if exists "clubs read" on public.clubs;
create policy "clubs read" on public.clubs for select using (
  status = 'active' or private.is_owner() or created_by = auth.uid() or private.is_club_member(id));
