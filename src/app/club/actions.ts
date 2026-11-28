"use server";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccount } from "@/lib/account";
import { createServiceClient } from "@/lib/supabase/admin";
import { MAX_CREATED, clubRole, createUserClub, declineInvite, inviteFriends, joinClub, type ClubFull } from "@/lib/club-membership";
import type { ActionState } from "@/components/action-form";
import { tr } from "@/i18n/server";
import { clubsText } from "@/i18n/dict/clubs";

const UUID = /^[0-9a-f-]{36}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function clubById(id: string): Promise<ClubFull | null> {
  if (!UUID.test(id)) return null;
  const { data } = await createServiceClient().from("clubs")
    .select("id, name, slug, description, status, created_by, created_at, invite_token").eq("id", id).maybeSingle();
  return (data as ClubFull | null) ?? null;
}

/** Un utente crea un club: parte in attesa, poi si invitano gli amici dalla sua pagina. */
export async function createClubAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const account = await requireAccount("/club/nuovo");
  const t = await tr(clubsText);
  const name = str(formData, "name");
  const description = str(formData, "description");
  if (name.length < 2 || name.length > 80) return { error: t.nameLength };
  if (description.length > 500) return { error: t.descriptionLength };
  const r = await createUserClub(account.userId, name, description || null);
  if ("error" in r) return { error: r.error === "limit" ? t.limitReached(MAX_CREATED) : r.error === "name" ? t.nameTaken : t.cantSave };
  redirect(`/club/${r.club.slug}`);
}

/** Un membro del club invita dei suoi amici (finché il club non è sospeso). */
export async function inviteFriendsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const account = await requireAccount("/");
  const t = await tr(clubsText);
  const club = await clubById(str(formData, "club_id"));
  if (!club || club.status === "suspended") return { error: t.cantSave };
  const role = await clubRole(club.id, account.userId);
  if (!role.member && !role.clubAdmin && !role.owner) return { error: t.cantSave };
  const ids = formData.getAll("user_id").map(String).filter((x) => UUID.test(x));
  if (!ids.length) return { error: t.noneSelected };
  const n = await inviteFriends(club, account.userId, ids);
  refresh();
  return n ? { ok: t.invitesSent(n) } : { error: t.cantSave };
}

/** Accetta l'invito (o entra con il link del club, se il codice è giusto). */
export async function joinClubAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const t = await tr(clubsText);
  const club = await clubById(str(formData, "club_id"));
  if (!club || club.status === "suspended") return { error: t.cantSave };
  const account = await requireAccount(`/club/${club.slug}`);
  const role = await clubRole(club.id, account.userId);
  if (role.member) return { ok: t.alreadyMember };
  if (!role.invited && str(formData, "token") !== club.invite_token) return { error: t.linkInvalid };
  const activated = await joinClub(club, account.userId);
  refresh();
  return { ok: activated ? t.activatedNow : t.joined };
}

export async function declineClubAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const account = await requireAccount("/");
  const t = await tr(clubsText);
  const club = await clubById(str(formData, "club_id"));
  if (!club) return { error: t.cantSave };
  await declineInvite(club.id, account.userId);
  refresh();
  return { ok: t.declined };
}

/** Chi ha creato un club ancora in attesa lo annulla: spariscono il club e gli inviti. */
export async function cancelClubAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const account = await requireAccount("/club");
  const t = await tr(clubsText);
  const club = await clubById(str(formData, "club_id"));
  if (!club || club.status !== "pending" || club.created_by !== account.userId) return { error: t.cantSave };
  const { error } = await createServiceClient().from("clubs").delete().eq("id", club.id).eq("status", "pending");
  if (error) return { error: t.cantSave };
  redirect("/club");
}

/** Un membro esce dal club (e, se lo amministrava, smette di gestirlo). Chi gioca nei circuiti resta nei circuiti. */
export async function leaveClubAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const account = await requireAccount("/club");
  const t = await tr(clubsText);
  const club = await clubById(str(formData, "club_id"));
  if (!club) return { error: t.cantSave };
  const svc = createServiceClient();
  await Promise.all([
    svc.from("club_members").delete().eq("club_id", club.id).eq("user_id", account.userId),
    svc.from("club_admins").delete().eq("club_id", club.id).eq("user_id", account.userId),
  ]);
  redirect("/club");
}
