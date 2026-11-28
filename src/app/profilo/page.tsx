import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { requireAccount } from "@/lib/account";
import { createServiceClient } from "@/lib/supabase/admin";
import { pointsLabel, statusLabel } from "@/lib/labels";
import { DEFAULT_RANKING, parseRankingSettings } from "@/lib/domain/ranking";
import { Avatar } from "@/components/avatar";
import { AvatarUploader } from "./avatar-uploader";
import { formatDeadline, registrationIsOpen } from "@/lib/registration";
import { logout } from "../login/actions";
import { cancelRequest, toggleAdminOnly, updateProfile } from "./actions";
import { getLocale, tr } from "@/i18n/server";
import { intlTag } from "@/i18n/locale";
import { accountProfileText } from "@/i18n/dict/account-profile";
import { clubsText } from "@/i18n/dict/clubs";
import { myClubs } from "@/lib/club-membership";
import { hasServiceKey } from "@/lib/organizer";

export async function generateMetadata() {
  return { title: (await tr(accountProfileText)).title };
}
const input = "rounded border bg-transparent px-3 py-2";
const muted = "text-sm text-neutral-600 dark:text-neutral-400";

export default async function ProfilePage() {
  const t = await tr(accountProfileText);
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/" className={`${muted} hover:underline`}>{t.backToRankings}</Link>
      <Suspense fallback={<p data-loading className={`mt-6 ${muted}`}>{t.loading}</p>}><Profile /></Suspense>
    </main>
  );
}

async function Profile() {
  const account = await requireAccount("/profilo");
  const [t, l, tc] = await Promise.all([tr(accountProfileText), getLocale(), tr(clubsText)]);
  const clubs = hasServiceKey() ? await myClubs(account.userId) : [];
  const svc = createServiceClient();
  const [{ data: memberships }, { data: requests }, { data: all }, { data: friendlies }, { count: friendRequests }] = await Promise.all([
    svc.from("championship_players").select("rating, games_played, championships(id, name, slug, kind, settings)").eq("player_id", account.player.id),
    svc.from("championship_requests").select("id, status, created_at, championships(name, slug)").eq("user_id", account.userId)
      .neq("status", "approved").order("created_at", { ascending: false }).limit(20),
    svc.from("championships").select("id, name, slug, kind").order("name"),
    svc.from("tournaments").select("id, name, starts_on, status, public_code").eq("owner_user_id", account.userId).neq("status", "closed")
      .order("created_at", { ascending: false }).limit(30),
    svc.from("friendships").select("user_a", { count: "exact", head: true })
      .or(`user_a.eq.${account.userId},user_b.eq.${account.userId}`).eq("status", "pending").neq("requested_by", account.userId),
  ]);
  type C = { id: string; name: string; slug: string };
  const mine = (memberships ?? []).map((m) => ({ ...(m.championships as unknown as C & { kind: string; settings: unknown }), rating: m.rating as number, games: m.games_played as number }))
    .sort((a, b) => a.name.localeCompare(b.name));
  // Posizione in classifica di ogni lega (chi non ha ancora giocato non ha posizione).
  const { data: positions } = mine.length ? await svc.from("championship_ranking").select("championship_id, position, games_played")
    .eq("player_id", account.player.id).in("championship_id", mine.map((m) => m.id)) : { data: [] };
  const posOf = new Map((positions ?? []).map((p) => [p.championship_id as string, (p.games_played as number) > 0 ? p.position as number : null]));

  const mineIds = new Set(mine.map((m) => m.id));
  const { data: openRows } = mine.length ? await svc.from("tournaments")
    .select("id, name, starts_on, status, public_code, championship_id, registration_open, registration_deadline")
    .in("championship_id", [...mineIds]).eq("status", "draft").eq("registration_open", true) : { data: [] };
  const open = (openRows ?? []).filter((t) => registrationIsOpen(t));
  const { data: myEntries } = open.length ? await svc.from("entry_members").select("tournament_id")
    .eq("player_id", account.player.id).in("tournament_id", open.map((t) => t.id)) : { data: [] };
  const enrolledIn = new Set((myEntries ?? []).map((e) => e.tournament_id as string));
  const pending = (requests ?? []).filter((r) => r.status === "pending");
  const pendingSlugs = new Set(pending.map((r) => (r.championships as unknown as C).slug));
  const others = (all ?? []).filter((c) => !mineIds.has(c.id) && !pendingSlugs.has(c.slug));
  return (
    <div className="space-y-10">
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <Avatar name={account.player.full_name} path={account.player.avatar_path} size="h-20 w-20 text-2xl" />
          <div>
            <h1 className="text-3xl font-bold">{account.player.full_name}</h1>
            <AvatarUploader hasPhoto={Boolean(account.player.avatar_path)} />
          </div>
        </div>
        <div className="flex items-center gap-3 text-sm">
          {account.isAdmin && <Link href="/admin" className="underline">{t.administration}</Link>}
          <Link href="/amici" className="underline">{t.friends}{friendRequests ? t.friendRequests(friendRequests) : ""}</Link>
          {!account.adminOnly && <Link href={`/giocatore/${account.player.id}`} className="underline">{t.publicCard}</Link>}
        </div>
      </div>

      {!account.adminOnly && open.length > 0 && (
        <section className="rounded-lg border-2 border-emerald-600 p-4">
          <h2 className="text-xl font-semibold">{t.openTournaments}</h2>
          <ul className="mt-2 divide-y">
            {open.map((o) => (
              <li key={o.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <Link href={`/t/${o.public_code}`} className="font-medium hover:underline">{o.name}</Link>
                <span className={muted}>{enrolledIn.has(o.id) ? t.enrolled : t.notEnrolled}
                  {o.registration_deadline ? t.closes(formatDeadline(o.registration_deadline, l)) : ""}</span>
              </li>))}
          </ul>
        </section>)}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{tc.myClubsTitle}</h2>
          <Link href="/club/nuovo" className="btn-outline px-3 py-1.5 text-sm">＋ {tc.createOwnClub}</Link>
        </div>
        {clubs.length === 0 ? <p className={`mt-2 ${muted}`}>{tc.noMyClubs}</p> : (
          <ul className="mt-2 divide-y">
            {clubs.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/club/${c.slug}`} className="font-medium hover:underline">{c.name}</Link>
                <span className="flex flex-wrap gap-1.5">
                  {c.invited && <span className="rounded-full bg-green-600 px-2 text-xs font-bold text-white">{tc.invitationBadge}</span>}
                  {c.status === "pending" && <span className="rounded-full bg-amber-400 px-2 text-xs font-bold text-ink">{tc.pendingBadge}</span>}
                  {c.status === "suspended" && <span className="badge-muted">{tc.suspendedBadge}</span>}
                  {c.admin && <span className="badge-muted">{tc.adminBadge}</span>}
                </span>
              </li>))}
          </ul>)}
      </section>

      <section>
        <h2 className="text-xl font-semibold">{t.myLeagues}</h2>
        {mine.length === 0 ? <p className={`mt-2 ${muted}`}>{t.noLeagues}</p> : (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {mine.map((m) => {
              const pos = posOf.get(m.id) ?? null;
              const s = parseRankingSettings(m.settings);
              const label = pointsLabel(("settings" in s ? s.settings : DEFAULT_RANKING).label, l).toLowerCase();
              return (
                <li key={m.id}>
                  <Link href={`/c/${m.slug}`} className="card flex h-full items-center gap-4 border-l-4 !border-l-brand transition hover:border-brand">
                    <span className="w-12 shrink-0 text-center font-display text-3xl font-bold leading-none">{pos ? `#${pos}` : "—"}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-display text-lg font-bold uppercase">{m.name}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted">
                        <span className="badge-muted">{m.kind === "doubles" ? t.doubles : t.singles}</span>
                        <span className="tabular-nums"><strong className="text-ink dark:text-white">{m.rating}</strong> {label} · {t.games(m.games)}</span>
                      </span>
                    </span>
                    <span aria-hidden="true" className="text-2xl text-muted">›</span>
                  </Link>
                </li>);
            })}
          </ul>)}
        {pending.length > 0 && (
          <>
            <h3 className="mt-4 font-medium">{t.pendingRequests}</h3>
            <ul className="mt-1 space-y-1">
              {pending.map((r) => (
                <li key={r.id} className="flex items-center gap-3">{(r.championships as unknown as C).name}
                  <ActionForm action={cancelRequest} submitLabel={t.cancel} primary={false} inline>
                    <input type="hidden" name="request_id" value={r.id} />
                  </ActionForm>
                </li>))}
            </ul>
          </>)}
        {(requests ?? []).some((r) => r.status === "rejected") && (
          <p className={`mt-2 ${muted}`}>{t.rejectedRequests((requests ?? []).filter((r) => r.status === "rejected").map((r) => (r.championships as unknown as C).name).join(", "))}</p>)}
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{t.myFriendlies}</h2>
          <Link href="/amichevole/nuovo" className="btn-primary text-sm">{t.createFriendly}</Link>
        </div>
        {(friendlies ?? []).length === 0 ? <p className={`mt-2 ${muted}`}>{t.noFriendlies}</p> : (
          <ul className="mt-2 divide-y">
            {friendlies!.map((f) => (
              <li key={f.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <Link href={`/gestione/${f.id}`} className="font-medium hover:underline">{f.name}</Link>
                <span className={muted}>{f.starts_on ? new Date(f.starts_on).toLocaleDateString(intlTag(l)) + " · " : ""}{statusLabel(f.status as string, l)} ·{" "}
                  <Link href={`/t/${f.public_code}`} className="underline">{t.publicPage}</Link></span>
              </li>))}
          </ul>)}
      </section>

      {others.length > 0 && (
        <section>
          <h2 className="text-xl font-semibold">{t.otherLeagues}</h2>
          <ul className="mt-2 divide-y">
            {others.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{c.name} <span className={muted}>· {c.kind === "doubles" ? t.doubles : t.singles}</span></span>
                <Link href={`/partecipa/${c.slug}`} className="rounded border px-3 py-1 text-sm">{t.askToJoin}</Link>
              </li>))}
          </ul>
        </section>)}

      <section>
        <h2 className="text-xl font-semibold">{t.myData}</h2>
        <ActionForm action={updateProfile} submitLabel={t.save} className="mt-2">
          <input name="full_name" defaultValue={account.player.full_name} required maxLength={80} className={`${input} w-full sm:max-w-sm`} aria-label={t.fullName} />
        </ActionForm>
        <div className={`mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 ${muted}`}>
          <span>{t.email} {account.email} · <Link href="/nuova-password" className="underline">{t.changePassword}</Link></span>
          <form action={logout}><button className="btn-outline px-3 py-1 text-sm">{t.logout}</button></form>
        </div>
      </section>

      {account.isAdmin && (
        <section className={`rounded-lg border-2 p-4 ${account.adminOnly ? "border-brand" : "border-line"}`}>
          <h2 className="text-xl font-semibold">{t.adminOnlyTitle}</h2>
          <p className={`mt-1 ${muted}`}>{account.adminOnly ? t.adminOnlyOn : t.adminOnlyOff}</p>
          {/* key: cambiando modalità il modulo riparte da zero, senza l'esito della volta prima. */}
          <ActionForm key={String(account.adminOnly)} action={toggleAdminOnly} submitLabel={account.adminOnly ? t.adminOnlyDisable : t.adminOnlyEnable}
            confirmText={account.adminOnly ? undefined : t.adminOnlyConfirm} primary={account.adminOnly} className="mt-3">
            <input type="hidden" name="on" value={account.adminOnly ? "0" : "1"} />
          </ActionForm>
        </section>)}
    </div>
  );
}
