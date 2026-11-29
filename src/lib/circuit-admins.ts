import "server-only";
import { createServiceClient } from "./supabase/admin";
import { makeSiteAdmin } from "./club-membership";

/**
 * Chi nomina gli amministratori di un circuito: il proprietario del sito e gli amministratori del club
 * a cui appartiene il circuito (se il club è attivo).
 */
export async function canAppointCircuitAdmins(championshipId: string, userId: string, owner: boolean): Promise<boolean> {
  if (owner) return true;
  const svc = createServiceClient();
  const { data: ch } = await svc.from("championships").select("club_id, clubs(status)").eq("id", championshipId).maybeSingle();
  const club = ch?.clubs as unknown as { status: string } | null;
  if (!ch?.club_id || club?.status !== "active") return false;
  const { data } = await svc.from("club_admins").select("user_id").eq("club_id", ch.club_id as string).eq("user_id", userId).maybeSingle();
  return Boolean(data);
}

export type CircuitManager = { userId: string; label: string; fromClub: boolean };

/** Chi gestisce il circuito: nome (o email), e se il potere viene dal club (si toglie dal club, non da qui). */
export async function circuitManagers(championshipId: string): Promise<CircuitManager[]> {
  const svc = createServiceClient();
  const { data } = await svc.from("championship_admins").select("user_id, from_club").eq("championship_id", championshipId);
  const rows = data ?? [];
  if (!rows.length) return [];
  const { data: names } = await svc.from("players").select("user_id, full_name").in("user_id", rows.map((r) => r.user_id as string));
  const nameOf = new Map((names ?? []).map((n) => [n.user_id as string, n.full_name as string]));
  return Promise.all(rows.map(async (r) => {
    let label = nameOf.get(r.user_id as string);
    if (!label) label = (await svc.auth.admin.getUserById(r.user_id as string)).data.user?.email ?? "?";
    return { userId: r.user_id as string, label, fromClub: Boolean(r.from_club) };
  })).then((list) => list.sort((a, b) => a.label.localeCompare(b.label, "it")));
}

/**
 * Chi si può nominare: i giocatori del circuito che hanno un account e, per il proprietario,
 * anche gli amministratori del sito. Esclusi quelli che già lo gestiscono.
 */
export async function circuitPickable(championshipId: string, owner: boolean): Promise<{ userId: string; label: string }[]> {
  const svc = createServiceClient();
  const [{ data: players }, { data: current }, { data: siteAdmins }] = await Promise.all([
    svc.from("championship_players").select("players!inner(user_id, full_name)").eq("championship_id", championshipId).not("players.user_id", "is", null),
    svc.from("championship_admins").select("user_id").eq("championship_id", championshipId),
    owner ? svc.from("admins").select("user_id").eq("role", "admin") : Promise.resolve({ data: [] as { user_id: string }[] }),
  ]);
  const taken = new Set((current ?? []).map((r) => r.user_id as string));
  const out = new Map<string, string>();
  for (const p of (players ?? []) as unknown as { players: { user_id: string; full_name: string } }[]) out.set(p.players.user_id, p.players.full_name);
  for (const a of siteAdmins ?? []) {
    const id = a.user_id as string;
    if (!out.has(id)) out.set(id, (await svc.auth.admin.getUserById(id)).data.user?.email ?? "?");
  }
  return [...out].filter(([u]) => !taken.has(u)).map(([userId, label]) => ({ userId, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "it"));
}

/** Nomina un amministratore del circuito (assegnazione «a mano», che resta anche se cambiano i club). */
export async function appointCircuitAdmin(championshipId: string, userId: string): Promise<boolean> {
  await makeSiteAdmin(userId);
  const { error } = await createServiceClient().from("championship_admins")
    .upsert({ championship_id: championshipId, user_id: userId }, { onConflict: "championship_id,user_id", ignoreDuplicates: true });
  return !error;
}

/** Toglie un amministratore nominato a mano (chi lo è grazie al club si toglie dal club). */
export async function dismissCircuitAdmin(championshipId: string, userId: string): Promise<boolean> {
  const { error } = await createServiceClient().from("championship_admins").delete()
    .eq("championship_id", championshipId).eq("user_id", userId).is("from_club", null);
  return !error;
}
