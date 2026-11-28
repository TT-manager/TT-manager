import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { requireOwner } from "@/lib/auth";
import { listAdminUsers } from "@/lib/admins";
import { clubAdmins } from "@/lib/club";
import { createServiceClient } from "@/lib/supabase/admin";
import { addClubAdmin, deleteClub, removeClubAdmin, setCircuitClub, updateClub } from "../actions";
import { tr } from "@/i18n/server";
import { clubsText } from "@/i18n/dict/clubs";

const input = "rounded border bg-transparent px-3 py-2";
const muted = "text-sm text-muted";

/** Un club (solo il proprietario): nome e descrizione, i suoi circuiti, i suoi amministratori. */
export default async function ClubAdminPage({ params }: PageProps<"/admin/club/[id]">) {
  await requireOwner();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const t = await tr(clubsText);
  const svc = createServiceClient();
  const [{ data: club }, { data: circuits }, admins, everyAdmin] = await Promise.all([
    svc.from("clubs").select("id, name, slug, description").eq("id", id).maybeSingle(),
    svc.from("championships").select("id, name, club_id, clubs(name)").order("name"),
    clubAdmins(id),
    listAdminUsers(),
  ]);
  if (!club) notFound();
  type Row = { id: string; name: string; club_id: string | null; clubs: { name: string } | null };
  const all = (circuits ?? []) as unknown as Row[];
  const mine = all.filter((c) => c.club_id === id);
  const others = all.filter((c) => c.club_id !== id);
  const adminIds = new Set(admins.map((a) => a.userId));
  const addable = everyAdmin.filter((a) => !adminIds.has(a.userId));
  const hidden = <input type="hidden" name="club_id" value={id} />;

  return (
    <main className="space-y-10">
      <div>
        <Link href="/admin/club" className={`${muted} hover:underline`}>{t.backToClubs}</Link>
        <h1 className="mt-2 text-2xl font-bold uppercase">{club.name}</h1>
        <p className={muted}>{t.kind} · <Link href={`/club/${club.slug}`} className="underline">{t.publicPage}</Link></p>
      </div>

      <section>
        <h2 className="text-lg font-semibold">{t.circuitsTitle}</h2>
        {mine.length === 0 ? <p className={`mt-2 ${muted}`}>{t.noCircuits}</p> : (
          <ul className="mt-2 divide-y divide-line">
            {mine.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <Link href={`/admin/campionati/${c.id}`} className="font-medium hover:text-brand">{c.name}</Link>
                <ActionForm action={setCircuitClub} submitLabel={t.removeFromClub} primary={false} inline>
                  {hidden}<input type="hidden" name="championship_id" value={c.id} /><input type="hidden" name="remove" value="1" />
                </ActionForm>
              </li>))}
          </ul>)}
        {others.length > 0 && (
          <ActionForm action={setCircuitClub} submitLabel={t.add} primary={false} className="mt-3">
            {hidden}
            <label className="grid gap-1 text-sm">{t.addCircuit}
              <select name="championship_id" required defaultValue="" className={`select-arrow ${input} sm:max-w-sm`}>
                <option value="" disabled>{t.pickCircuit}</option>
                {others.map((c) => <option key={c.id} value={c.id}>{c.name}{c.clubs ? ` (${t.fromOtherClub(c.clubs.name)})` : ""}</option>)}
              </select></label>
          </ActionForm>)}
      </section>

      <section>
        <h2 className="text-lg font-semibold">{t.adminsTitle}</h2>
        <p className={`mt-1 ${muted}`}>{t.adminsNote}</p>
        {admins.length === 0 ? <p className={`mt-2 ${muted}`}>{t.noAdmins}</p> : (
          <ul className="mt-2 divide-y divide-line">
            {admins.map((a) => (
              <li key={a.userId} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="[overflow-wrap:anywhere]">{a.email}</span>
                <ActionForm action={removeClubAdmin} submitLabel={t.remove} primary={false} inline>
                  {hidden}<input type="hidden" name="user_id" value={a.userId} />
                </ActionForm>
              </li>))}
          </ul>)}
        {addable.length > 0 ? (
          <ActionForm action={addClubAdmin} submitLabel={t.add} primary={false} className="mt-3">
            {hidden}
            <select name="user_id" required defaultValue="" aria-label={t.pickAdmin} className={`select-arrow ${input} w-full sm:max-w-sm`}>
              <option value="" disabled>{t.pickAdmin}</option>
              {addable.map((a) => <option key={a.userId} value={a.userId}>{a.email}</option>)}
            </select>
          </ActionForm>
        ) : <p className={`mt-3 ${muted}`}>{t.noAdminsAvailable} <Link href="/admin/amministratori" className="underline">›</Link></p>}
      </section>

      <section>
        <h2 className="text-lg font-semibold">{t.dataTitle}</h2>
        <ActionForm action={updateClub} submitLabel={t.save} className="mt-2">
          {hidden}
          <div className="grid gap-3">
            <label className="grid gap-1">{t.name}<input name="name" defaultValue={club.name} required maxLength={80} className={input} /></label>
            <label className="grid gap-1">{t.description}
              <textarea name="description" defaultValue={club.description ?? ""} maxLength={500} rows={3} className={input} placeholder={t.descriptionPlaceholder} /></label>
          </div>
        </ActionForm>
      </section>

      <section className="rounded-lg border border-red-600/40 p-4">
        <h2 className="text-lg font-semibold">{t.deleteClub}</h2>
        <ActionForm action={deleteClub} submitLabel={t.deleteClub} confirmText={t.deleteConfirm} primary={false} className="mt-2">{hidden}</ActionForm>
      </section>
    </main>
  );
}
