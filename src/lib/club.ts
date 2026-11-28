import "server-only";
import { createServiceClient } from "./supabase/admin";
import { createServerSupabase } from "./supabase/server";

/** Club: l'organizzatore di uno o più circuiti, con i suoi amministratori. */
export type Club = { id: string; name: string; slug: string; description: string | null; city: string | null };

const COLUMNS = "id, name, slug, description, city";

/** Indirizzo leggibile a partire dal nome (es. «Ping Pong Epyco» → «ping-pong-epyco»). */
export function slugify(name: string, fallback = "club") {
  const slug = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || fallback;
  return slug === "nuovo" ? "nuovo-club" : slug; // /club/nuovo è la pagina per crearne uno
}

export async function listClubs(): Promise<Club[]> {
  const { data } = await (await createServerSupabase()).from("clubs").select(COLUMNS).order("name");
  return (data ?? []) as Club[];
}

export async function getClub(id: string): Promise<Club | null> {
  const { data } = await (await createServerSupabase()).from("clubs").select(COLUMNS).eq("id", id).maybeSingle();
  return (data as Club | null) ?? null;
}

export async function getClubBySlug(slug: string): Promise<Club | null> {
  const { data } = await (await createServerSupabase()).from("clubs").select(COLUMNS).eq("slug", slug).maybeSingle();
  return (data as Club | null) ?? null;
}

/** Club di cui l'utente è amministratore (per creare circuiti dentro il club). */
export async function clubsAdministeredBy(userId: string): Promise<Club[]> {
  const svc = createServiceClient();
  const { data: rows } = await svc.from("club_admins").select("club_id").eq("user_id", userId);
  const ids = (rows ?? []).map((r) => r.club_id as string);
  if (!ids.length) return [];
  const { data } = await svc.from("clubs").select(COLUMNS).in("id", ids).order("name");
  return (data ?? []) as Club[];
}

/** Amministratori di un club (id ed email), per la pagina del proprietario. */
export async function clubAdmins(clubId: string): Promise<{ userId: string; email: string }[]> {
  const svc = createServiceClient();
  const { data } = await svc.from("club_admins").select("user_id").eq("club_id", clubId).order("created_at");
  return Promise.all((data ?? []).map(async (r) => {
    const { data: u } = await svc.auth.admin.getUserById(r.user_id as string);
    return { userId: r.user_id as string, email: u.user?.email ?? "?" };
  }));
}

/** Nome e indirizzo del club di ogni circuito indicato (per mostrarlo sulle schede dei circuiti). */
export async function clubsOfChampionships(championshipIds: string[]): Promise<Map<string, { name: string; slug: string }>> {
  const out = new Map<string, { name: string; slug: string }>();
  if (!championshipIds.length) return out;
  const { data } = await (await createServerSupabase()).from("championships")
    .select("id, clubs(name, slug)").in("id", championshipIds).not("club_id", "is", null);
  for (const r of data ?? []) {
    const c = r.clubs as unknown as { name: string; slug: string } | null;
    if (c) out.set(r.id as string, c);
  }
  return out;
}
