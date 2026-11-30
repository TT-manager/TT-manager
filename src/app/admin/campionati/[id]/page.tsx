import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { DisputedChallenges } from "@/components/challenges";
import { DeleteLeague } from "./delete-league";
import { AdminTournamentCard, tournamentOrder } from "@/components/admin-tournament-card";
import { CopyField } from "@/components/copy-field";
import { siteOrigin } from "@/lib/origin";
import { hasServiceKey } from "@/lib/organizer";
import { createServiceClient } from "@/lib/supabase/admin";
import { canAppointCircuitAdmins, circuitManagers, circuitPickable } from "@/lib/circuit-admins";
import { getLocale, tr } from "@/i18n/server";
import { adminLeaguesText } from "@/i18n/dict/admin-leagues";
import { addChampionshipAdmin, decideRequest, disableInvite, regenerateInvite, recomputeAction, removeChampionshipAdmin, removeMember, renameChampionship, setVisibility } from "../actions";
import { pointsLabel } from "@/lib/labels";
import { ChampionshipHeader, input, loadManagedChampionship, muted } from "./shared";

export async function generateMetadata() {
  return { title: (await tr(adminLeaguesText)).leagueTitle };
}

export default async function ChampionshipPage({ params }: PageProps<"/admin/campionati/[id]">) {
  const { id } = await params;
  const { admin, supabase, championship: c } = await loadManagedChampionship(id);
  const tx = await tr(adminLeaguesText);
  const l = await getLocale();
  const [{ data: ranking }, { data: tournaments }, admins] = await Promise.all([
    supabase.from("championship_ranking").select("player_id, full_name, club, rating, games_played, position").eq("championship_id", id).order("position").order("full_name"),
    supabase.from("tournaments").select("id, name, starts_on, status, ranked").eq("championship_id", id).neq("status", "closed").order("starts_on", { ascending: false, nullsFirst: false }),
    hasServiceKey() ? circuitManagers(id) : Promise.resolve([] as Awaited<ReturnType<typeof circuitManagers>>),
  ]);
  const owner = admin.role === "owner";
  const canAppoint = hasServiceKey() && await canAppointCircuitAdmins(id, admin.userId, owner);
  const pickable = canAppoint ? await circuitPickable(id, owner) : [];
  const hidden = <input type="hidden" name="championship_id" value={id} />;
  const { requests, unclaimed, invite } = await loadJoinData(id);
  const inviteUrl = invite ? `${await siteOrigin()}/partecipa/${c.slug}?invito=${invite}` : null;

  return (
    <main className="space-y-10">
      <ChampionshipHeader c={c} current="" />
      {hasServiceKey() && <DisputedChallenges championshipId={id} />}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{tx.tournaments}</h2>
          <Link href={`/admin/tornei/nuovo?campionato=${id}`} className="btn-primary">{tx.newTournament}</Link>
        </div>
        {(tournaments ?? []).length === 0 ? <p className={`mt-2 ${muted}`}>{tx.noTournamentsYet}</p> : (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {[...tournaments!].sort((x, y) => tournamentOrder(x.status) - tournamentOrder(y.status)).map((t) => (
              <li key={t.id}>
                <AdminTournamentCard t={t} l={l} noDate={tx.noDate} friendlyLabel={t.ranked ? null : tx.friendly} />
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3"><Link href={`/admin/tornei?campionato=${id}&stato=chiusi`} className="text-sm text-brand underline">{tx.closedTournamentsLink}</Link></p>
      </section>

      <section>
        <h2 className="text-lg font-semibold">{tx.ranking(pointsLabel(c.settings.label, l).toLowerCase())}</h2>
        {(ranking ?? []).length === 0 ? <p className={`mt-2 ${muted}`}>{tx.addPlayersBelow}</p> : (
          <table className="mt-2 w-full text-left text-sm">
            <thead><tr className="border-b"><th className="py-1">#</th><th>{tx.player}</th><th className="text-right">{c.settings.label}</th><th className="text-right">{tx.matches}</th><th /></tr></thead>
            <tbody>
              {ranking!.map((r) => (
                <tr key={r.player_id} className="border-b last:border-0">
                  <td className="py-1.5">{r.position}</td>
                  <td>{r.full_name}{r.club && <span className={muted}> · {r.club}</span>}</td>
                  <td className="text-right font-mono">{r.rating}</td>
                  <td className="text-right">{r.games_played}</td>
                  <td className="text-right">
                    {r.games_played === 0 && (
                      <ActionForm action={removeMember} submitLabel={tx.remove} primary={false} inline confirmText={tx.confirmRemoveMember(r.full_name)}>
                        {hidden}<input type="hidden" name="player_id" value={r.player_id} />
                      </ActionForm>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ActionForm action={recomputeAction} submitLabel={tx.recompute} primary={false} className="mt-3">{hidden}</ActionForm>
        <p className={`mt-1 ${muted}`}>{tx.recomputeNote}</p>
      </section>

      <section id="richieste" className="scroll-mt-24">
        <h2 className="text-lg font-semibold">{tx.joinRequests}{requests.length > 0 && ` (${requests.length})`}</h2>
        {requests.length === 0 ? <p className={`mt-2 ${muted}`}>{tx.noPendingRequests}</p> : (
          <ul className="mt-2 divide-y">
            {requests.map((r) => (
              <li key={r.id} className="py-3">
                <p><strong>{r.name}</strong> <span className={muted}>{r.email}{r.viaInvite && tx.viaInvite}</span></p>
                <ActionForm action={decideRequest} submitLabel={tx.confirm} primary={false} className="mt-2 flex flex-wrap items-center gap-3">
                  {hidden}<input type="hidden" name="request_id" value={r.id} />
                  <select name="decision" defaultValue="approve" className={`select-arrow ${input}`} aria-label={tx.decision}>
                    <option value="approve">{tx.approve}</option><option value="reject">{tx.reject}</option>
                  </select>
                  {unclaimed.length > 0 && (
                    <select name="link_player_id" defaultValue={r.claimId ?? ""} className={`select-arrow ${input}`} aria-label={tx.linkTo}>
                      <option value="">{tx.asNewPlayer}</option>
                      {unclaimed.map((u) => <option key={u.id} value={u.id}>{tx.linkToName(u.name)}{u.id === r.claimId ? tx.saysItsHim : ""}</option>)}
                    </select>)}
                </ActionForm>
              </li>))}
          </ul>)}
      </section>

      <section>
        <h2 className="text-lg font-semibold">{tx.inviteLink}</h2>
        <p className={`mt-1 ${muted}`}>{tx.inviteIntro}
          {" "}{tx.inviteIntro2}</p>
        {inviteUrl ? <div className="mt-2"><CopyField value={inviteUrl} label={tx.inviteLink} /></div> : <p className="mt-2">{tx.noActiveLink}</p>}
        <div className="mt-2 flex flex-wrap gap-4">
          <ActionForm action={regenerateInvite} submitLabel={inviteUrl ? tx.createNewLink : tx.createLink} primary={false}
            confirmText={inviteUrl ? tx.confirmNewLink : undefined}>{hidden}</ActionForm>
          {inviteUrl && <ActionForm action={disableInvite} submitLabel={tx.disableLink} primary={false} confirmText={tx.confirmDisableLink}>{hidden}</ActionForm>}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold">{tx.visibility}</h2>
        <ActionForm action={setVisibility} submitLabel={tx.save} primary={false} className="mt-2 flex flex-wrap items-center gap-3">
          {hidden}
          <label className="flex items-center gap-2"><input type="checkbox" name="is_public" defaultChecked={c.isPublic} /> {tx.publicLeague}</label>
        </ActionForm>
        <p className={`mt-1 ${muted}`}>{tx.visibilityNote}</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold">{tx.leagueName}</h2>
        <ActionForm action={renameChampionship} submitLabel={tx.saveName} primary={false} className="mt-2 flex flex-wrap items-center gap-3">
          {hidden}<input name="name" defaultValue={c.name} required maxLength={100} className={`${input} sm:w-96`} aria-label={tx.name} />
        </ActionForm>
      </section>

      <section>
        <h2 className="text-lg font-semibold">{tx.whoManages}</h2>
        <p className={`mt-1 ${muted}`}>{canAppoint ? tx.whoManagesNote : tx.whoManagesReadOnly}</p>
        {admins.length === 0 ? <p className={`mt-2 ${muted}`}>{tx.noCircuitAdmins}</p> : (
          <ul className="mt-2 divide-y divide-line">
            {admins.map((a) => (
              <li key={a.userId} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="[overflow-wrap:anywhere]">{a.label}
                  {a.fromClub && <span className="badge-muted ml-2">{tx.fromClubBadge}</span>}</span>
                {canAppoint && !a.fromClub && (
                  <ActionForm action={removeChampionshipAdmin} submitLabel={tx.remove} primary={false} inline confirmText={tx.confirmRemoveAdmin(a.label)}>
                    {hidden}<input type="hidden" name="user_id" value={a.userId} />
                  </ActionForm>)}
              </li>))}
          </ul>)}
        {canAppoint && (pickable.length > 0 ? (
          <ActionForm action={addChampionshipAdmin} submitLabel={tx.add} primary={false} className="mt-3">
            {hidden}
            <select name="user_id" required defaultValue="" aria-label={tx.chooseAdmin} className={`select-arrow ${input} w-full sm:max-w-sm`}>
              <option value="" disabled>{tx.chooseAdmin}</option>
              {pickable.map((p) => <option key={p.userId} value={p.userId}>{p.label}</option>)}
            </select>
          </ActionForm>
        ) : <p className={`mt-3 ${muted}`}>{tx.noOneToAppoint}</p>)}
      </section>

      {admin.role === "owner" && hasServiceKey() && <DeleteLeague id={id} name={c.name} lost={await lostSummary(id, (ranking ?? []).length)} />}
    </main>
  );
}

async function loadJoinData(cid: string) {
  if (!hasServiceKey()) return { requests: [], unclaimed: [], invite: null };
  const svc = createServiceClient();
  const [{ data: reqs }, { data: free }, { data: inv }] = await Promise.all([
    svc.from("championship_requests").select("id, user_id, claim_player_id, via_invite").eq("championship_id", cid).eq("status", "pending").order("created_at"),
    svc.from("championship_players").select("player_id, players!inner(full_name, user_id)").eq("championship_id", cid).is("players.user_id", null),
    svc.from("championship_invites").select("token").eq("championship_id", cid).maybeSingle(),
  ]);
  const userIds = (reqs ?? []).map((r) => r.user_id as string);
  const { data: owners } = userIds.length ? await svc.from("players").select("user_id, full_name").in("user_id", userIds) : { data: [] };
  const nameOf = new Map((owners ?? []).map((o) => [o.user_id as string, o.full_name as string]));
  const requests = await Promise.all((reqs ?? []).map(async (r) => {
    const { data } = await svc.auth.admin.getUserById(r.user_id as string);
    return { id: r.id as number, name: nameOf.get(r.user_id as string) ?? "?", email: data.user?.email ?? "", claimId: r.claim_player_id as string | null, viaInvite: r.via_invite as boolean };
  }));
  const unclaimed = (free ?? []).map((f) => ({ id: f.player_id as string, name: (f.players as unknown as { full_name: string }).full_name }))
    .sort((a, b) => a.name.localeCompare(b.name, "it"));
  return { requests, unclaimed, invite: (inv?.token as string | undefined) ?? null };
}

/** Cosa si perde eliminando la lega, in breve. */
async function lostSummary(id: string, players: number) {
  const tx = await tr(adminLeaguesText);
  const svc = createServiceClient();
  const [{ count: tournaments }, { count }] = await Promise.all([
    svc.from("tournaments").select("id", { count: "exact", head: true }).eq("championship_id", id),
    svc.from("challenges").select("id", { count: "exact", head: true }).eq("championship_id", id),
  ]);
  return tx.lostSummary(players, tournaments ?? 0, count ?? 0);
}
