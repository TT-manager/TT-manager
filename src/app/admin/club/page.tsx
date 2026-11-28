import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { requireAdmin } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/admin";
import { createClub } from "./actions";
import { tr } from "@/i18n/server";
import { clubsText } from "@/i18n/dict/clubs";

export async function generateMetadata() {
  return { title: (await tr(clubsText)).adminTitle };
}
const input = "rounded border bg-transparent px-3 py-2";

/** Club: il proprietario del sito li vede tutti (e ne crea di attivi); un amministratore di club vede i suoi. */
export default async function ClubsAdminPage() {
  const admin = await requireAdmin();
  const owner = admin.role === "owner";
  const t = await tr(clubsText);
  const svc = createServiceClient();
  const { data: mine } = owner ? { data: null } : await svc.from("club_admins").select("club_id").eq("user_id", admin.userId);
  const only = mine ? (mine ?? []).map((r) => r.club_id as string) : null;
  const clubsQ = svc.from("clubs").select("id, name, slug, status").order("name");
  const [{ data: clubs }, { data: circuits }, { data: admins }] = await Promise.all([
    only ? clubsQ.in("id", only.length ? only : ["00000000-0000-0000-0000-000000000000"]) : clubsQ,
    svc.from("championships").select("club_id").not("club_id", "is", null),
    svc.from("club_admins").select("club_id"),
  ]);
  const count = (rows: { club_id: string }[] | null, id: string) => (rows ?? []).filter((r) => r.club_id === id).length;
  return (
    <main className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">{t.adminTitle}{clubs?.length ? <span className="ml-2 text-base font-normal text-muted">({clubs.length})</span> : null}</h1>
        <p className="mt-1 text-sm text-muted">{t.adminIntro}</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Link href="/club/nuovo" className="btn-outline px-3 py-1.5 text-sm">＋ {t.createOwnClub}</Link>
          <Link href="/club" className="text-sm underline">{t.myClubsLink} ›</Link>
        </div>
        {!clubs?.length ? <p className="mt-4 text-muted">{t.none}</p> : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {clubs.map((c) => (
              <li key={c.id}>
                <Link href={`/admin/club/${c.id}`} className="card flex h-full items-center justify-between gap-3 border-l-4 !border-l-brand transition hover:border-brand">
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-display text-xl font-bold uppercase">{c.name}</span>
                      {c.status === "pending" && <span className="rounded-full bg-amber-400 px-2 text-xs font-bold text-ink">{t.pendingBadge}</span>}
                      {c.status === "suspended" && <span className="badge-muted">{t.suspendedBadge}</span>}
                    </span>
                    <span className="mt-1 block text-sm text-muted">
                      {t.circuitsCount(count(circuits as { club_id: string }[] | null, c.id))} · {t.adminsCount(count(admins as { club_id: string }[] | null, c.id))}</span>
                  </span>
                  <span aria-hidden="true" className="text-2xl text-muted">›</span>
                </Link>
              </li>))}
          </ul>)}
      </div>

      {owner ? (
        <section className="border-t-2 border-line pt-8">
          <h2 className="text-lg font-semibold">＋ {t.newClub}</h2>
          <div className="mt-3 rounded-lg border border-dashed p-4">
            <ActionForm action={createClub} submitLabel={t.create}>
              <div className="grid gap-3">
                <label className="grid gap-1">{t.name}<input name="name" required maxLength={80} className={input} placeholder={t.namePlaceholder} /></label>
                <label className="grid gap-1">{t.description}
                  <textarea name="description" maxLength={500} rows={2} className={input} placeholder={t.descriptionPlaceholder} /></label>
              </div>
            </ActionForm>
          </div>
        </section>
      ) : null}
    </main>
  );
}
