import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { CopyField } from "@/components/copy-field";
import { Icon } from "@/components/icons";
import { listAdminUsers } from "@/lib/admins";
import { clubAdmins } from "@/lib/club";
import { clubCircuitCards, clubPeople, clubRoster, requireClubManager } from "@/lib/club-membership";
import { siteOrigin } from "@/lib/origin";
import { createServiceClient } from "@/lib/supabase/admin";
import { addClubAdmin, deleteClub, removeClubAdmin, setCircuitClub, setClubSuspended, updateClub } from "../actions";
import { tr } from "@/i18n/server";
import { clubsText } from "@/i18n/dict/clubs";

const input = "rounded border bg-transparent px-3 py-2";
const muted = "text-sm text-muted";

/**
 * Un club, per il proprietario del sito o per un suo amministratore: circuiti, amministratori, nome e descrizione,
 * link d'invito. Solo il proprietario sposta circuiti tra i club, sospende ed elimina.
 */
export default async function ClubAdminPage({ params }: PageProps<"/admin/club/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const me = await requireClubManager(id);
  const t = await tr(clubsText);
  const svc = createServiceClient();
  const [{ data: club }, { data: circuits }, admins, people, siteAdmins, cards, roster] = await Promise.all([
    svc.from("clubs").select("id, name, slug, description, status, invite_token").eq("id", id).maybeSingle(),
    svc.from("championships").select("id, name, club_id, clubs(name)").order("name"),
    clubAdmins(id),
    clubPeople(id),
    me.owner ? listAdminUsers() : Promise.resolve([]),
    clubCircuitCards(id),
    clubRoster(id),
  ]);
  if (!club) notFound();
  type Row = { id: string; name: string; club_id: string | null; clubs: { name: string } | null };
  const all = (circuits ?? []) as unknown as Row[];
  const mine = all.filter((c) => c.club_id === id);
  const others = me.owner ? all.filter((c) => c.club_id !== id) : [];
  const adminIds = new Set(admins.map((a) => a.userId));
  // Chi si può nominare: le persone del club e, per il proprietario, anche gli amministratori del sito.
  const pickable = new Map(people.map((p) => [p.userId, p.name]));
  for (const a of siteAdmins) if (!pickable.has(a.userId)) pickable.set(a.userId, a.email);
  const addable = [...pickable].filter(([u]) => !adminIds.has(u)).sort((a, b) => a[1].localeCompare(b[1], "it"));
  const nameOf = (userId: string, email: string) => pickable.get(userId) ?? email;
  const hidden = <input type="hidden" name="club_id" value={id} />;
  const inviteUrl = `${await siteOrigin()}/club/${club.slug}?invito=${club.invite_token}`;

  return (
    <main className="space-y-10">
      <div>
        <Link href="/admin/club" className={`${muted} hover:underline`}>{t.backToClubs}</Link>
        <h1 className="mt-2 flex flex-wrap items-center gap-2 text-2xl font-bold uppercase">{club.name}
          {club.status === "pending" && <span className="rounded-full bg-amber-400 px-2 text-xs font-bold normal-case text-ink">{t.pendingBadge}</span>}
          {club.status === "suspended" && <span className="badge-muted normal-case">{t.suspendedBadge}</span>}</h1>
        <p className={muted}>{t.kind} · <Link href={`/club/${club.slug}`} className="underline">{t.publicPage}</Link></p>
      </div>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t.circuitsTitle}</h2>
          {club.status === "active" && <Link href={`/admin/campionati?club=${id}#nuovo`} className="btn-primary">{t.newCircuit}</Link>}
        </div>
        {mine.length === 0 ? <p className={`mt-2 ${muted}`}>{t.noCircuits}</p> : (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {mine.map((c) => {
              const card = cards.find((x) => x.id === c.id);
              return (
                <li key={c.id} className="rounded-lg border border-line bg-white/[0.03] p-4">
                  <Link href={`/admin/campionati/${c.id}`} className="group flex items-center justify-between gap-3">
                    <span>
                      <span className="block text-lg font-semibold group-hover:text-brand">{c.name}</span>
                      <span className={`mt-1 block ${muted}`}>
                        {card ? t.playersCount(card.players) : ""}{card && card.live > 0 && <> · <span className="font-medium text-brand">{t.liveCount(card.live)}</span></>}
                      </span>
                    </span>
                    <Icon name="next" className="h-5 w-5 shrink-0 text-muted group-hover:text-brand" />
                  </Link>
                  {me.owner && (
                    <ActionForm action={setCircuitClub} submitLabel={t.removeFromClub} primary={false} inline className="mt-3">
                      {hidden}<input type="hidden" name="championship_id" value={c.id} /><input type="hidden" name="remove" value="1" />
                    </ActionForm>)}
                </li>);
            })}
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
                <span className="[overflow-wrap:anywhere]">{nameOf(a.userId, a.email)}</span>
                {(me.owner || a.userId !== me.userId) && (
                  <ActionForm action={removeClubAdmin} submitLabel={t.remove} primary={false} inline>
                    {hidden}<input type="hidden" name="user_id" value={a.userId} />
                  </ActionForm>)}
              </li>))}
          </ul>)}
        {addable.length > 0 ? (
          <ActionForm action={addClubAdmin} submitLabel={t.add} primary={false} className="mt-3">
            {hidden}
            <select name="user_id" required defaultValue="" aria-label={t.pickAdmin} className={`select-arrow ${input} w-full sm:max-w-sm`}>
              <option value="" disabled>{t.pickAdmin}</option>
              {addable.map(([u, name]) => <option key={u} value={u}>{name}</option>)}
            </select>
          </ActionForm>
        ) : <p className={`mt-3 ${muted}`}>{t.noAdminsAvailable}</p>}
      </section>

      <section>
        <h2 className="text-lg font-semibold">{t.rosterTitle}</h2>
        <p className={`mt-1 ${muted}`}>{t.rosterNote}</p>
        {[[t.rosterMembers, roster.members], [t.rosterPlayers, roster.players], [t.rosterInvited, roster.invited]].map(([label, list]) => {
          const people = list as { userId: string; name: string }[];
          const shown = people.slice(0, 8), rest = people.slice(8);
          return (
            <div key={label as string} className="mt-4">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">{label as string} · {people.length}</h3>
              {people.length === 0 ? <p className={`mt-1 ${muted}`}>{t.rosterEmpty}</p> : (
                <ul className="mt-1 divide-y divide-line">
                  {shown.map((p) => <li key={p.userId} className="py-1.5 [overflow-wrap:anywhere]">{p.name}</li>)}
                </ul>)}
              {rest.length > 0 && (
                <details className="mt-1">
                  <summary className="cursor-pointer py-1.5 text-sm text-brand">{t.showAll(people.length)}</summary>
                  <ul className="divide-y divide-line">
                    {rest.map((p) => <li key={p.userId} className="py-1.5 [overflow-wrap:anywhere]">{p.name}</li>)}
                  </ul>
                </details>)}
            </div>);
        })}
      </section>

      {club.status !== "suspended" && (
        <section>
          <h2 className="text-lg font-semibold">{t.inviteLinkTitle}</h2>
          <p className={`mt-1 ${muted}`}>{t.shareLink}</p>
          <div className="mt-2"><CopyField value={inviteUrl} label={t.inviteLinkTitle} /></div>
        </section>)}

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

      <section className="space-y-4 rounded-lg border border-red-600/40 p-4">
        {me.owner && club.status !== "pending" && (
          <div>
            <h2 className="text-lg font-semibold">{t.suspendTitle}</h2>
            <p className={muted}>{t.suspendNote}</p>
            <ActionForm action={setClubSuspended} submitLabel={club.status === "suspended" ? t.unsuspend : t.suspend} primary={false} className="mt-2">
              {hidden}<input type="hidden" name="on" value={club.status === "suspended" ? "0" : "1"} />
            </ActionForm>
          </div>)}
        <div>
          <h2 className="text-lg font-semibold">{t.deleteClub}</h2>
          {me.owner || mine.length === 0
            ? <ActionForm action={deleteClub} submitLabel={t.deleteClub} confirmText={t.deleteConfirm} danger icon={<Icon name="trash" className="h-4 w-4" />} className="mt-2">{hidden}</ActionForm>
            : <p className={muted}>{t.deleteOnlyEmpty}</p>}
        </div>
      </section>
    </main>
  );
}
