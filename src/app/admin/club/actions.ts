"use server";
import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/admin";
import { slugify } from "@/lib/club";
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

/** Nuovo club (solo il proprietario del sito): poi si apre la sua pagina per assegnare circuiti e amministratori. */
export async function createClub(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const owner = await requireOwner();
  const t = await tr(clubsText);
  const v = await readClub(formData);
  if ("error" in v) return { error: v.error };
  const svc = createServiceClient();
  const base = slugify(v.name);
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    const { data, error } = await svc.from("clubs").insert({ ...v, slug, created_by: owner.userId }).select("id").single();
    if (!error) { revalidatePath("/admin/club"); redirect(`/admin/club/${data.id}`); }
    if (error.code !== "23505") return { error: t.cantSave };
    // Nome già usato (indice sul nome) o solo indirizzo già usato: nel primo caso ci si ferma.
    if (error.message.includes("clubs_name_unique")) return { error: t.nameTaken };
  }
  return { error: t.cantSave };
}

export async function updateClub(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireOwner();
  const t = await tr(clubsText);
  const id = str(formData, "club_id");
  if (!UUID.test(id)) return { error: t.cantSave };
  const v = await readClub(formData);
  if ("error" in v) return { error: v.error };
  const { error } = await createServiceClient().from("clubs").update(v).eq("id", id);
  if (error?.code === "23505") return { error: t.nameTaken };
  if (error) return { error: t.cantSave };
  revalidatePath("/admin/club", "layout"); refresh();
  return { ok: t.saved };
}

/** Mette un circuito nel club (anche spostandolo da un altro) o lo toglie. I poteri degli amministratori seguono da soli. */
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

export async function addClubAdmin(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireOwner();
  const t = await tr(clubsText);
  const clubId = str(formData, "club_id");
  const userId = str(formData, "user_id");
  if (!UUID.test(clubId) || !UUID.test(userId)) return { error: t.cantSave };
  const svc = createServiceClient();
  // Solo tra gli amministratori del sito (servono per entrare nella gestione).
  const { data: admin } = await svc.from("admins").select("user_id").eq("user_id", userId).maybeSingle();
  if (!admin) return { error: t.cantSave };
  const { error } = await svc.from("club_admins").upsert({ club_id: clubId, user_id: userId }, { onConflict: "club_id,user_id", ignoreDuplicates: true });
  if (error) return { error: t.cantSave };
  refresh();
  return { ok: t.adminAdded };
}

export async function removeClubAdmin(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireOwner();
  const t = await tr(clubsText);
  const clubId = str(formData, "club_id");
  const userId = str(formData, "user_id");
  if (!UUID.test(clubId) || !UUID.test(userId)) return { error: t.cantSave };
  const { error } = await createServiceClient().from("club_admins").delete().eq("club_id", clubId).eq("user_id", userId);
  if (error) return { error: t.cantSave };
  refresh();
  return { ok: t.adminRemoved };
}

/** Elimina il club: i suoi circuiti restano, senza club (e senza i poteri che venivano dal club). */
export async function deleteClub(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireOwner();
  const t = await tr(clubsText);
  const id = str(formData, "club_id");
  if (!UUID.test(id)) return { error: t.cantSave };
  const { error } = await createServiceClient().from("clubs").delete().eq("id", id);
  if (error) return { error: t.cantSave };
  revalidatePath("/admin/club", "layout"); revalidatePath("/");
  redirect("/admin/club");
}
