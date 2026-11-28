import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { CopyField } from "@/components/copy-field";
import { ShareButton } from "@/components/share-button";
import { Icon } from "@/components/icons";
import { getAccount } from "@/lib/account";
import { canSeeChampionship, getChampionships } from "@/lib/data";
import { MIN_FOUNDERS, PENDING_DAYS, clubBySlugFull, clubRole, memberCount } from "@/lib/club-membership";
import { friendUserIds } from "@/lib/friends";
import { hasServiceKey } from "@/lib/organizer";
import { siteOrigin } from "@/lib/origin";
import { createServiceClient } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { cancelClubAction, declineClubAction, inviteFriendsAction, joinClubAction, leaveClubAction } from "../actions";
import { tr } from "@/i18n/server";
import { clubsText } from "@/i18n/dict/clubs";
import { publicLeagueText } from "@/i18n/dict/public-home";

export async function generateMetadata({ params }: PageProps<"/club/[slug]">) {
  const { slug } = await params;
  const { data } = /^[a-z0-9-]{1,60}$/.test(slug)
    ? await (await createServerSupabase()).from("clubs").select("name, description").eq("slug", slug).maybeSingle() : { data: null };
  return { title: (data?.name as string | undefined) ?? (await tr(clubsText)).kind, description: (data?.description as string | null) ?? undefined };
}

export default async function ClubPage({ params, searchParams }: PageProps<"/club/[slug]">) {
  const t = await tr(clubsText);
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/" className="text-sm text-muted hover:underline">{t.allLeagues}</Link>
      <Suspense fallback={<p data-loading className="mt-6 text-muted">…</p>}><Club params={params} searchParams={searchParams} /></Suspense>
    </main>
  );
}

/**
 * Pagina di un club: chi è, i suoi circuiti e i tornei in corso. Un club in attesa o sospeso lo vede solo
 * chi ne fa parte (o è invitato, o ha il link d'invito) e il proprietario del sito. Ogni circuito resta
 * pubblico o riservato come sempre: di quelli riservati si vede solo il nome.
 */
async function Club({ params, searchParams }: { params: PageProps<"/club/[slug]">["params"]; searchParams: PageProps<"/club/[slug]">["searchParams"] }) {
  const { slug } = await params;
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) notFound();
  if (!hasServiceKey()) notFound();
  const club = await clubBySlugFull(slug);
  if (!club) notFound();
  const token = String((await searchParams).invito ?? "");
  const account = await getAccount();
  const role = await clubRole(club.id, account?.userId ?? null);
  const withLink = token === club.invite_token;
  const insider = role.owner || role.clubAdmin || role.member || role.invited;
  if (club.status === "suspended" && !role.owner && !role.clubAdmin) notFound();
  if (club.status === "pending" && !insider && !withLink) notFound();

  const [t, tl] = [await tr(clubsText), await tr(publicLeagueText)];
  const svc = createServiceClient();
  const { data: rows } = await svc.from("championships").select("id").eq("club_id", club.id);
  const ids = new Set((rows ?? []).map((r) => r.id as string));
  const circuits = (await getChampionships()).filter((c) => ids.has(c.id));
  const visible = await Promise.all(circuits.map((c) => canSeeChampionship(c)));
  const seen = circuits.filter((_, i) => visible[i]);

  const [{ data: players }, { data: live }, { data: clubMembers }] = await Promise.all([
    ids.size ? svc.from("championship_players").select("championship_id, player_id, players!inner(active, user_id)").in("championship_id", [...ids]).eq("players.active", true)
      : Promise.resolve({ data: [] }),
    seen.length ? (await createServerSupabase()).from("tournaments_public").select("name, public_code, status, championship_id")
      .in("championship_id", seen.map((c) => c.id)).in("status", ["groups", "knockout"]) : Promise.resolve({ data: [] }),
    svc.from("club_members").select("user_id, status").eq("club_id", club.id),
  ]);
  const inCircuits = (players ?? []) as unknown as { championship_id: string; player_id: string; players: { user_id: string | null } }[];
  const perCircuit = (id: string) => inCircuits.filter((m) => m.championship_id === id).length;
  // Persone del club: chi gioca nei circuiti più i membri (senza contare due volte chi ha un account).
  const people = new Set(inCircuits.map((m) => m.players.user_id ?? `p:${m.player_id}`));
  for (const m of clubMembers ?? []) if (m.status === "member") people.add(m.user_id as string);
  const members = await memberCount(club.id);

  // Invitare: chi è nel club (o lo gestisce), finché il club non è sospeso.
  const canInvite = Boolean(account) && club.status !== "suspended" && (role.member || role.clubAdmin || role.owner);
  let friends: { userId: string; name: string }[] = [];
  if (canInvite && account) {
    const taken = new Set((clubMembers ?? []).map((m) => m.user_id as string));
    const ids2 = (await friendUserIds(account.userId)).filter((u) => !taken.has(u));
    if (ids2.length) {
      const { data } = await svc.from("players").select("user_id, full_name").in("user_id", ids2);
      friends = (data ?? []).map((p) => ({ userId: p.user_id as string, name: p.full_name as string })).sort((a, b) => a.name.localeCompare(b.name, "it"));
    }
  }
  const inviteUrl = `${await siteOrigin()}/club/${club.slug}?invito=${club.invite_token}`;
  const hidden = <input type="hidden" name="club_id" value={club.id} />;

  const invitePanel = canInvite && (
    <div className="space-y-3">
      {friends.length > 0 ? (
        <ActionForm action={inviteFriendsAction} submitLabel={t.sendInvites} primary={club.status === "pending"}>
          {hidden}
          <p className="text-sm text-muted">{t.inviteFriendsHint}</p>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {friends.map((f) => (
              <li key={f.userId}><label className="flex items-center gap-2"><input type="checkbox" name="user_id" value={f.userId} /> {f.name}</label></li>))}
          </ul>
        </ActionForm>
      ) : <p className="text-sm text-muted">{t.noFriendsToInvite}</p>}
      <div>
        <p className="mb-1 text-sm text-muted">{t.shareLink}</p>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1"><CopyField value={inviteUrl} label={t.shareLink} /></div>
          <ShareButton url={inviteUrl} text={t.shareText(club.name)} label={t.share} />
        </div>
      </div>
    </div>);

  return (
    <>
      <header className="mt-4 overflow-hidden rounded-2xl bg-ink text-white shadow-lg">
        <div className="relative p-6">
          <div aria-hidden="true" className="absolute -right-12 -top-12 h-44 w-44 rounded-full bg-brand/85" />
          <div className="relative">
            <p className="flex items-center gap-2 text-sm uppercase tracking-widest text-white/60">{t.kind}
              {club.status === "pending" && <span className="rounded-full bg-amber-400 px-2 text-xs font-bold normal-case tracking-normal text-ink">{t.pendingBadge}</span>}
              {club.status === "suspended" && <span className="rounded-full bg-white/20 px-2 text-xs font-bold normal-case tracking-normal">{t.suspendedBadge}</span>}
            </p>
            <h1 className="text-4xl font-bold">{club.name}</h1>
            {club.description && <p className="mt-2 max-w-xl whitespace-pre-line text-white/80">{club.description}</p>}
            <p className="mt-2 text-sm text-white/75">{t.circuitsCount(circuits.length)} · {t.membersCount(people.size)}</p>
            {(role.clubAdmin || role.owner) && (
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href={`/admin/club/${club.id}`} className="btn border border-white/30 py-1.5 text-sm hover:bg-white/10">{t.manageClub}</Link>
                {club.status === "active" && <Link href={`/admin/campionati?club=${club.id}#nuovo`} className="btn-primary py-1.5 text-sm">{t.newCircuit}</Link>}
              </div>)}
          </div>
        </div>
      </header>

      {role.invited && (
        <section className="mt-6 rounded-xl border-2 border-green-600 bg-green-600/10 p-4">
          <p className="font-bold">{t.invitedTitle(club.name)}</p>
          <p className="text-sm text-muted">{t.invitedText}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <ActionForm action={joinClubAction} submitLabel={t.accept} inline={false}>{hidden}</ActionForm>
            <ActionForm action={declineClubAction} submitLabel={t.decline} primary={false} inline>{hidden}</ActionForm>
          </div>
        </section>)}

      {withLink && !role.member && !role.invited && club.status !== "suspended" && (
        <section className="mt-6 rounded-xl border-2 border-green-600 bg-green-600/10 p-4">
          <p className="font-bold">{t.joinTitle(club.name)}</p>
          {account
            ? <ActionForm action={joinClubAction} submitLabel={t.joinButton} className="mt-1">{hidden}<input type="hidden" name="token" value={token} /></ActionForm>
            : <Link href={`/login?next=${encodeURIComponent(`/club/${club.slug}?invito=${token}`)}`} className="btn-primary mt-3">{t.loginToJoin}</Link>}
        </section>)}

      {club.status === "pending" && role.member && (
        <section className="mt-6 rounded-xl border-2 border-amber-400 bg-amber-400/10 p-4">
          <h2 className="font-display text-xl font-bold uppercase">{t.pendingTitle}</h2>
          <p className="mt-1">{t.pendingText(members, MIN_FOUNDERS)}</p>
          <p className="text-sm text-muted">{t.pendingExpires(PENDING_DAYS)}</p>
          <h3 className="mt-4 font-semibold">{t.inviteTitle}</h3>
          <div className="mt-2">{invitePanel}</div>
        </section>)}

      {(live ?? []).length > 0 && (
        <section className="mt-8">
          <h2 className="flex items-center gap-2 text-2xl font-bold uppercase"><span className="live-dot text-brand" /> {t.liveTitle}</h2>
          <ul className="mt-3 grid gap-3">
            {(live ?? []).map((x) => (
              <li key={x.public_code as string}><Link href={`/t/${x.public_code}`} className="card block font-display text-xl font-bold uppercase hover:border-brand">{x.name as string}</Link></li>))}
          </ul>
        </section>)}

      {club.status !== "pending" && (
        <section className="mt-8">
          <h2 className="text-2xl font-bold uppercase">{t.circuits}</h2>
          {circuits.length === 0 ? <p className="mt-3 text-muted">{t.noCircuits}</p> : (
            <ul className="mt-3 grid gap-3 sm:grid-cols-2">
              {circuits.map((c, i) => (
                <li key={c.id}>
                  <Link href={`/c/${c.slug}`} className="card flex h-full items-center justify-between gap-3 border-l-4 !border-l-brand transition hover:border-brand">
                    <span className="min-w-0">
                      <span className="block truncate font-display text-xl font-bold uppercase">{c.name}</span>
                      <span className="mt-1 block text-sm text-muted">
                        {tl.leagueKind(c.kind === "doubles")} · {visible[i] ? t.membersCount(perCircuit(c.id)) : t.privateCircuit}
                      </span>
                    </span>
                    <span aria-hidden="true" className="text-2xl text-muted">›</span>
                  </Link>
                </li>))}
            </ul>)}
        </section>)}

      {club.status === "active" && canInvite && (
        <details className="card mt-8">
          <summary className="cursor-pointer font-semibold">{t.inviteTitle}</summary>
          <div className="mt-3">{invitePanel}</div>
        </details>)}

      {/* In fondo: chi l'ha creato annulla un club in attesa; un membro può uscire. */}
      {account && club.status === "pending" && club.created_by === account.userId ? (
        <div className="mt-10 border-t border-line pt-4">
          <ActionForm action={cancelClubAction} submitLabel={t.cancelCreation} confirmText={t.cancelConfirm} danger icon={<Icon name="trash" className="h-4 w-4" />}>{hidden}</ActionForm>
        </div>
      ) : account && (role.member || role.clubAdmin) && (
        <div className="mt-10 border-t border-line pt-4">
          <ActionForm action={leaveClubAction} submitLabel={t.leaveClub} confirmText={t.leaveConfirm} danger icon={<Icon name="logout" className="h-4 w-4" />}>{hidden}</ActionForm>
        </div>)}
    </>
  );
}
