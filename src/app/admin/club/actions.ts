"use server";
import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/admin";
import { slugify } from "@/lib/club";
import { clubPeople, makeClubAdmin, requireClubManager } from "@/lib/club-membership";
import type { ActionState } from "@/components/action-form";
import { tr } from "@/i18n/server";
import { clubsText } from "@/i18n/dict/clubs";

const UUID = /^[0-9a-f-]{36}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Nome e descrizione validi, oppure l'errore da mostrare. */
async function readClub(formData: FormData) {
  const t = await tr(clubsText);
  const name = str(formData, "name");
  const description = str(formData, "description");
  if (name.length < 2 || name.length > 80) return { error: t.nameLength } as const;
  if (description.length > 500) return { error: t.descriptionLength } as const;
  return { name, description: description || null } as const;
}

/** Nuovo club dal proprietario del sito: è subito attivo. Poi si apre la sua pagina per circuiti e amministratori. */
export async function createClub(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const owner = await requireOwner();
  const t = await tr(clubsText);
  const v = await readClub(formData);
  if ("error" in v) return { error: v.error };
  const svc = createServiceClient();
  const base = slugify(v.name);
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    const { data, error } = await svc.from("clubs")
      .insert({ ...v, slug, created_by: owner.userId, status: "active", activated_at: new Date().toISOString() }).select("id").single();
    if (!error) { revalidatePath("/admin/club"); redirect(`/admin/club/${data.id}`); }
    if (error.code !== "23505") return { error: t.cantSave };
    if (error.message.includes("clubs_name_unique")) return { error: t.nameTaken };
  }
  return { error: t.cantSave };
}

/** Nome e descrizione: il proprietario o un amministratore del club. */
export async function updateClub(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const t = await tr(clubsText);
  const id = str(formData, "club_id");
  if (!UUID.test(id)) return { error: t.cantSave };
  await requireClubManager(id);
  const v = await readClub(formData);
  if ("error" in v) return { error: v.error };
  const { error } = await createServiceClient().from("clubs").update(v).eq("id", id);
  if (error?.code === "23505") return { error: t.nameTaken };
  if (error) return { error: t.cantSave };
  revalidatePath("/admin/club", "layout"); revalidatePath("/club", "layout"); refresh();
  return { ok: t.saved };
}

/** Solo il proprietario: mette un circuito nel club (anche spostandolo da un altro) o lo toglie. */
export async function setCircuitClub(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireOwner();
  const t = await tr(clubsText);
  const cid = str(formData, "championship_id");
  const clubId = str(formData, "club_id");
  const remove = formData.get("remove") === "1";
  if (!UUID.test(cid) || !UUID.test(clubId)) return { error: t.cantSave };
  const svc = createServiceClient();
  const q = svc.from("championships").update({ club_id: remove ? null : clubId }).eq("id", cid);
  const { error } = remove ? await q.eq("club_id", clubId) : await q;
  if (error) return { error: t.cantSave };
  revalidatePath("/admin/club", "layout"); revalidatePath("/"); refresh();
  return { ok: remove ? t.circuitRemoved : t.circuitAdded };
}

/**
 * Nomina un amministratore del club: il proprietario sceglie tra gli amministratori del sito e le persone del club,
 * un amministratore del club tra le persone del club (membri e giocatori dei suoi circuiti).
 */
export async function addClubAdmin(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const t = await tr(clubsText);
  const clubId = str(formData, "club_id");
  const userId = str(formData, "user_id");
  if (!UUID.test(clubId) || !UUID.test(userId)) return { error: t.cantSave };
  const me = await requireClubManager(clubId);
  const svc = createServiceClient();
  const inClub = (await clubPeople(clubId)).some((p) => p.userId === userId);
  const siteAdmin = me.owner && Boolean((await svc.from("admins").select("user_id").eq("user_id", userId).maybeSingle()).data);
  if (!inClub && !siteAdmin) return { error: t.cantSave };
  await makeClubAdmin(clubId, userId);
  refresh();
  return { ok: t.adminAdded };
}

/** Toglie un amministratore del club (un amministratore del club non può togliere se stesso, per non lasciarlo senza nessuno). */
export async function removeClubAdmin(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const t = await tr(clubsText);
  const clubId = str(formData, "club_id");
  const userId = str(formData, "user_id");
  if (!UUID.test(clubId) || !UUID.test(userId)) return { error: t.cantSave };
  const me = await requireClubManager(clubId);
  if (!me.owner && userId === me.userId) return { error: t.cantRemoveSelf };
  const { error } = await createServiceClient().from("club_admins").delete().eq("club_id", clubId).eq("user_id", userId);
  if (error) return { error: t.cantSave };
  refresh();
  return { ok: t.adminRemoved };
}

/** Solo il proprietario: sospende o riattiva un club. */
export async function setClubSuspended(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireOwner();
  const t = await tr(clubsText);
  const id = str(formData, "club_id");
  if (!UUID.test(id)) return { error: t.cantSave };
  const on = formData.get("on") === "1";
  const { error } = await createServiceClient().from("clubs")
    .update(on ? { status: "suspended" } : { status: "active", activated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { error: t.cantSave };
  revalidatePath("/admin/club", "layout"); revalidatePath("/club", "layout"); refresh();
  return { ok: on ? t.suspended : t.unsuspended };
}

/**
 * Elimina il club. Il proprietario sempre (i circuiti restano, senza club); un amministratore del club
 * solo se il club non ha circuiti.
 */
export async function deleteClub(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const t = await tr(clubsText);
  const id = str(formData, "club_id");
  if (!UUID.test(id)) return { error: t.cantSave };
  const me = await requireClubManager(id);
  const svc = createServiceClient();
  if (!me.owner) {
    const { count } = await svc.from("championships").select("id", { count: "exact", head: true }).eq("club_id", id);
    if (count) return { error: t.deleteOnlyEmpty };
  }
  const { error } = await svc.from("clubs").delete().eq("id", id);
  if (error) return { error: t.cantSave };
  revalidatePath("/admin/club", "layout"); revalidatePath("/");
  redirect("/admin/club");
}
