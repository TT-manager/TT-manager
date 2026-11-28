import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { canSeeChampionship, getChampionships } from "@/lib/data";
import { getClubBySlug } from "@/lib/club";
import { hasServiceKey } from "@/lib/organizer";
import { createServiceClient } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { tr } from "@/i18n/server";
import { clubsText } from "@/i18n/dict/clubs";
import { publicLeagueText } from "@/i18n/dict/public-home";

export async function generateMetadata({ params }: PageProps<"/club/[slug]">) {
  const { slug } = await params;
  const club = /^[a-z0-9-]{1,60}$/.test(slug) ? await getClubBySlug(slug) : null;
  return { title: club?.name ?? (await tr(clubsText)).kind, description: club?.description ?? undefined };
}

export default async function ClubPage({ params }: PageProps<"/club/[slug]">) {
  const t = await tr(clubsText);
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/" className="text-sm text-muted hover:underline">{t.allLeagues}</Link>
      <Suspense fallback={<p data-loading className="mt-6 text-muted">…</p>}><Club params={params} /></Suspense>
    </main>
  );
}

/**
 * Pagina pubblica di un club: chi è, i suoi circuiti e i tornei in corso.
 * Ogni circuito resta pubblico o riservato come sempre: di quelli riservati si vede solo il nome.
 */
async function Club({ params }: { params: PageProps<"/club/[slug]">["params"] }) {
  const { slug } = await params;
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) notFound();
  const club = await getClubBySlug(slug);
  if (!club) notFound();
  const [t, tl] = [await tr(clubsText), await tr(publicLeagueText)];
  const { data: rows } = await (await createServerSupabase()).from("championships").select("id").eq("club_id", club.id);
  const ids = new Set((rows ?? []).map((r) => r.id as string));
  const circuits = (await getChampionships()).filter((c) => ids.has(c.id));
  const visible = await Promise.all(circuits.map((c) => canSeeChampionship(c)));
  const seen = circuits.filter((_, i) => visible[i]);

  // Giocatori attivi (una volta sola anche se in più circuiti) e tornei in corso dei circuiti visibili.
  const svc = hasServiceKey() ? createServiceClient() : null;
  const [{ data: members }, { data: live }] = await Promise.all([
    svc && ids.size ? svc.from("championship_players").select("championship_id, player_id, players!inner(active)").in("championship_id", [...ids]).eq("players.active", true)
      : Promise.resolve({ data: [] }),
    seen.length ? (await createServerSupabase()).from("tournaments_public").select("name, public_code, status, championship_id")
      .in("championship_id", seen.map((c) => c.id)).in("status", ["groups", "knockout"]) : Promise.resolve({ data: [] }),
  ]);
  const players = (members ?? []) as { championship_id: string; player_id: string }[];
  const perCircuit = (id: string) => players.filter((m) => m.championship_id === id).length;
  const total = new Set(players.map((m) => m.player_id)).size;

  return (
    <>
      <header className="mt-4 overflow-hidden rounded-2xl bg-ink text-white shadow-lg">
        <div className="relative p-6">
          <div aria-hidden="true" className="absolute -right-12 -top-12 h-44 w-44 rounded-full bg-brand/85" />
          <div className="relative">
            <p className="text-sm uppercase tracking-widest text-white/60">{t.kind}</p>
            <h1 className="text-4xl font-bold">{club.name}</h1>
            {club.description && <p className="mt-2 max-w-xl whitespace-pre-line text-white/80">{club.description}</p>}
            <p className="mt-2 text-sm text-white/75">{t.circuitsCount(circuits.length)} · {t.membersCount(total)}</p>
          </div>
        </div>
      </header>

      {(live ?? []).length > 0 && (
        <section className="mt-8">
          <h2 className="flex items-center gap-2 text-2xl font-bold uppercase"><span className="live-dot text-brand" /> {t.liveTitle}</h2>
          <ul className="mt-3 grid gap-3">
            {(live ?? []).map((x) => (
              <li key={x.public_code as string}><Link href={`/t/${x.public_code}`} className="card block font-display text-xl font-bold uppercase hover:border-brand">{x.name as string}</Link></li>))}
          </ul>
        </section>)}

      <section className="mt-8">
        <h2 className="text-2xl font-bold uppercase">{t.circuits}</h2>
        {circuits.length === 0 ? <p className="mt-3 text-muted">{t.noCircuits}</p> : (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {circuits.map((c, i) => (
              <li key={c.id}>
                <Link href={`/c/${c.slug}`} className="card flex h-full items-center justify-between gap-3 border-l-4 !border-l-brand transition hover:border-brand">
                  <span className="min-w-0">
                    <span className="block truncate font-display text-xl font-bold uppercase">{c.name}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
                      <span>{tl.leagueKind(c.kind === "doubles")}</span>
                      {visible[i] ? <span>· {t.membersCount(perCircuit(c.id))}</span> : <span className="badge-muted">{t.privateCircuit}</span>}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-2xl text-muted">›</span>
                </Link>
              </li>))}
          </ul>)}
      </section>
    </>
  );
}
