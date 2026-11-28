import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { requireAccount } from "@/lib/account";
import { myClubs } from "@/lib/club-membership";
import { hasServiceKey } from "@/lib/organizer";
import { declineClubAction, joinClubAction } from "./actions";
import { tr } from "@/i18n/server";
import { clubsText } from "@/i18n/dict/clubs";

export async function generateMetadata() {
  return { title: (await tr(clubsText)).myClubsTitle };
}

export default async function MyClubsPage() {
  const t = await tr(clubsText);
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold uppercase">{t.myClubsTitle}</h1>
        <Link href="/club/nuovo" className="btn-primary">＋ {t.createOwnClub}</Link>
      </div>
      <Suspense fallback={<p data-loading className="mt-6 text-muted">…</p>}><List /></Suspense>
    </main>
  );
}

/** I miei club: gli inviti da accettare in cima, poi i club di cui faccio parte o che amministro. */
async function List() {
  const account = await requireAccount("/club");
  const t = await tr(clubsText);
  const clubs = hasServiceKey() ? await myClubs(account.userId) : [];
  const invites = clubs.filter((c) => c.invited);
  const mine = clubs.filter((c) => !c.invited);
  return (
    <>
      {invites.length > 0 && (
        <section className="mt-6 space-y-3">
          {invites.map((c) => (
            <div key={c.id} className="rounded-xl border-2 border-green-600 bg-green-600/10 p-4">
              <p className="font-bold">{t.invitedTitle(c.name)}</p>
              <p className="text-sm text-muted">{t.invitedText}</p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <ActionForm action={joinClubAction} submitLabel={t.accept}><input type="hidden" name="club_id" value={c.id} /></ActionForm>
                <ActionForm action={declineClubAction} submitLabel={t.decline} primary={false} inline><input type="hidden" name="club_id" value={c.id} /></ActionForm>
              </div>
            </div>))}
        </section>)}

      {mine.length === 0 ? <p className="mt-6 text-muted">{t.noMyClubs}</p> : (
        <ul className="mt-6 grid gap-3">
          {mine.map((c) => (
            <li key={c.id}>
              <Link href={`/club/${c.slug}`} className="card flex items-center justify-between gap-3 border-l-4 !border-l-brand transition hover:border-brand">
                <span className="truncate font-display text-xl font-bold uppercase">{c.name}</span>
                <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
                  {c.status === "pending" && <span className="rounded-full bg-amber-400 px-2 text-xs font-bold text-ink">{t.pendingBadge}</span>}
                  {c.status === "suspended" && <span className="badge-muted">{t.suspendedBadge}</span>}
                  {c.admin && <span className="badge-muted">{t.adminBadge}</span>}
                </span>
              </Link>
            </li>))}
        </ul>)}
    </>
  );
}
