import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { requireOwner } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/admin";
import { createClub } from "./actions";
import { tr } from "@/i18n/server";
import { clubsText } from "@/i18n/dict/clubs";

export async function generateMetadata() {
  return { title: (await tr(clubsText)).adminTitle };
}
const input = "rounded border bg-transparent px-3 py-2";

/** Elenco dei club (solo il proprietario del sito) e creazione di un club nuovo. */
export default async function ClubsAdminPage() {
  await requireOwner();
  const t = await tr(clubsText);
  const svc = createServiceClient();
  const [{ data: clubs }, { data: circuits }, { data: admins }] = await Promise.all([
    svc.from("clubs").select("id, name, slug, description").order("name"),
    svc.from("championships").select("club_id").not("club_id", "is", null),
    svc.from("club_admins").select("club_id"),
  ]);
  const count = (rows: { club_id: string }[] | null, id: string) => (rows ?? []).filter((r) => r.club_id === id).length;
  return (
    <main className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">{t.adminTitle}{clubs?.length ? <span className="ml-2 text-base font-normal text-muted">({clubs.length})</span> : null}</h1>
        <p className="mt-1 text-sm text-muted">{t.adminIntro}</p>
        {!clubs?.length ? <p className="mt-4 text-muted">{t.none}</p> : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {clubs.map((c) => (
              <li key={c.id}>
                <Link href={`/admin/club/${c.id}`} className="card flex h-full items-center justify-between gap-3 border-l-4 !border-l-brand transition hover:border-brand">
                  <span className="min-w-0">
                    <span className="block truncate font-display text-xl font-bold uppercase">{c.name}</span>
                    <span className="mt-1 block text-sm text-muted">
                      {t.circuitsCount(count(circuits as { club_id: string }[] | null, c.id))} · {t.adminsCount(count(admins as { club_id: string }[] | null, c.id))}</span>
                  </span>
                  <span aria-hidden="true" className="text-2xl text-muted">›</span>
                </Link>
              </li>))}
          </ul>)}
      </div>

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
    </main>
  );
}
