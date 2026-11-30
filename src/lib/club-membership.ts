import "server-only";
import { createServiceClient } from "./supabase/admin";
import { friendUserIds } from "./friends";
import { notifyUsers } from "./notifications";
import { slugify } from "./club";

/** Membri (oltre a chi lo crea) necessari perché un club si attivi. */
export const MIN_FOUNDERS = 3;
/** Club che una persona può creare. */
export const MAX_CREATED = 2;
/** Giorni dopo i quali un club rimasto in attesa si cancella. */
export const PENDING_DAYS = 14;

export type ClubStatus = "pending" | "active" | "suspended";
export type ClubFull = {
  id: string; name: string; slug: string; description: string | null; status: ClubStatus;
  created_by: string | null; created_at: string; invite_token: string;
};

const svc = () => createServiceClient();

export async function clubBySlugFull(slug: string): Promise<ClubFull | null> {
  const { data } = await svc().from("clubs").select("id, name, slug, description, status, created_by, created_at, invite_token").eq("slug", slug).maybeSingle();
  return (data as ClubFull | null) ?? null;
}

/** Cosa può fare una persona su un club: proprietario del sito, amministratore del club, membro o invitato. */
export async function clubRole(clubId: string, userId: string | null) {
  if (!userId) return { owner: false, clubAdmin: false, member: false, invited: false };
  const s = svc();
  const [{ data: admin }, { data: ca }, { data: m }] = await Promise.all([
    s.from("admins").select("role").eq("user_id", userId).maybeSingle(),
    s.from("club_admins").select("user_id").eq("club_id", clubId).eq("user_id", userId).maybeSingle(),
    s.from("club_members").select("status").eq("club_id", clubId).eq("user_id", userId).maybeSingle(),
  ]);
  return {
    owner: admin?.role === "owner", clubAdmin: Boolean(ca && admin),
    member: m?.status === "member", invited: m?.status === "invited",
  };
}

/** Quanti membri (chi ha accettato) ha il club. */
export async function memberCount(clubId: string): Promise<number> {
  const { count } = await svc().from("club_members").select("user_id", { count: "exact", head: true }).eq("club_id", clubId).eq("status", "member");
  return count ?? 0;
}

/** Quanti club ha creato una persona (in attesa, attivi o sospesi). */
export async function createdCount(userId: string): Promise<number> {
  const { count } = await svc().from("clubs").select("id", { count: "exact", head: true }).eq("created_by", userId);
  return count ?? 0;
}

/**
 * Nuovo club creato da un utente: parte «in attesa», con chi lo crea come primo membro.
 * Restituisce il club, oppure il motivo per cui non si può creare.
 */
export async function createUserClub(userId: string, name: string, description: string | null):
  Promise<{ club: ClubFull } | { error: "limit" | "name" | "failed" }> {
  if ((await createdCount(userId)) >= MAX_CREATED) return { error: "limit" };
  const s = svc();
  const base = slugify(name);
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    const { data, error } = await s.from("clubs").insert({ name, description, slug, status: "pending", created_by: userId })
      .select("id, name, slug, description, status, created_by, created_at, invite_token").single();
    if (data) {
      await s.from("club_members").insert({ club_id: data.id, user_id: userId, status: "member" });
      return { club: data as ClubFull };
    }
    if (error?.code !== "23505") return { error: "failed" };
    if (error.message.includes("clubs_name_unique")) return { error: "name" };
  }
  return { error: "failed" };
}

/** Invita degli amici (solo amici di chi invita, non ancora nel club). Restituisce quanti inviti sono partiti. */
export async function inviteFriends(club: ClubFull, inviterId: string, userIds: string[]): Promise<number> {
  const friends = new Set(await friendUserIds(inviterId));
  const s = svc();
  const { data: already } = await s.from("club_members").select("user_id").eq("club_id", club.id);
  const taken = new Set((already ?? []).map((r) => r.user_id as string));
  const fresh = [...new Set(userIds)].filter((u) => friends.has(u) && !taken.has(u)).slice(0, 50);
  if (!fresh.length) return 0;
  const { error } = await s.from("club_members").insert(fresh.map((user_id) => ({ club_id: club.id, user_id, status: "invited", invited_by: inviterId })));
  if (error) return 0;
  const { data: me } = await s.from("players").select("full_name").eq("user_id", inviterId).maybeSingle();
  await notifyUsers(fresh, "club_invite", { club: club.name, from: (me?.full_name as string) ?? "" }, `/club/${club.slug}`);
  return fresh.length;
}

/**
 * Entra nel club: accettando un invito o con il link del club. Se il club era in attesa e raggiunge
 * i membri necessari, si attiva. Restituisce true se il club si è appena attivato.
 */
export async function joinClub(club: ClubFull, userId: string): Promise<boolean> {
  const s = svc();
  await s.from("club_members").upsert({ club_id: club.id, user_id: userId, status: "member" }, { onConflict: "club_id,user_id" });
  return club.status === "pending" ? maybeActivate(club) : false;
}

export async function declineInvite(clubId: string, userId: string) {
  await svc().from("club_members").delete().eq("club_id", clubId).eq("user_id", userId).eq("status", "invited");
}

/** Attiva il club quando ha abbastanza membri: chi l'ha creato diventa amministratore (anche della gestione del sito). */
async function maybeActivate(club: ClubFull): Promise<boolean> {
  if ((await memberCount(club.id)) < MIN_FOUNDERS) return false;
  const s = svc();
  // Solo il primo che arriva lo attiva (lo stato passa da in attesa ad attivo una volta sola).
  const { data } = await s.from("clubs").update({ status: "active", activated_at: new Date().toISOString() })
    .eq("id", club.id).eq("status", "pending").select("id");
  if (!data?.length) return false;
  if (club.created_by) await makeClubAdmin(club.id, club.created_by);
  const { data: members } = await s.from("club_members").select("user_id").eq("club_id", club.id).eq("status", "member");
  await notifyUsers((members ?? []).map((m) => m.user_id as string), "club_active", { club: club.name }, `/club/${club.slug}`);
  return true;
}

/** Rende una persona amministratore del sito con il ruolo semplice (se non lo è già): serve per entrare nella gestione. */
export async function makeSiteAdmin(userId: string) {
  await svc().from("admins").upsert({ user_id: userId, role: "admin" }, { onConflict: "user_id", ignoreDuplicates: true });
}

/**
 * Nomina un amministratore del club. Per entrare nella gestione serve essere amministratore del sito:
 * se non lo è, lo diventa con il ruolo semplice (i suoi poteri restano quelli dei club e circuiti assegnati).
 */
export async function makeClubAdmin(clubId: string, userId: string) {
  const s = svc();
  await makeSiteAdmin(userId);
  await s.from("club_admins").upsert({ club_id: clubId, user_id: userId }, { onConflict: "club_id,user_id", ignoreDuplicates: true });
}

/**
 * Persone che un amministratore può nominare amministratori del club: i membri del club
 * e chi gioca (con un account) in uno dei suoi circuiti. Con nome, per il menu.
 */
export async function clubPeople(clubId: string): Promise<{ userId: string; name: string }[]> {
  const s = svc();
  const [{ data: members }, { data: circuits }] = await Promise.all([
    s.from("club_members").select("user_id").eq("club_id", clubId).eq("status", "member"),
    s.from("championships").select("id").eq("club_id", clubId),
  ]);
  const ids = new Set((members ?? []).map((m) => m.user_id as string));
  if (circuits?.length) {
    const { data: players } = await s.from("championship_players").select("players!inner(user_id)")
      .in("championship_id", circuits.map((c) => c.id as string)).not("players.user_id", "is", null);
    for (const p of (players ?? []) as unknown as { players: { user_id: string } }[]) ids.add(p.players.user_id);
  }
  if (!ids.size) return [];
  const { data: names } = await s.from("players").select("user_id, full_name").in("user_id", [...ids]);
  return (names ?? []).map((n) => ({ userId: n.user_id as string, name: n.full_name as string }))
    .sort((a, b) => a.name.localeCompare(b.name, "it"));
}

/** Club in attesa da troppo tempo: si cancellano (attività giornaliera). Restituisce quanti. */
export async function prunePendingClubs(): Promise<number> {
  const before = new Date(Date.now() - PENDING_DAYS * 86_400_000).toISOString();
  const { data } = await svc().from("clubs").delete().eq("status", "pending").lt("created_at", before).select("id");
  return data?.length ?? 0;
}

/**
 * I club di una persona: quelli di cui è membro, quelli che amministra, quelli in cui gioca (ha un circuito del club)
 * e gli inviti in attesa.
 */
export async function myClubs(userId: string) {
  const s = svc();
  const [{ data: rows }, { data: adm }, { data: me }] = await Promise.all([
    s.from("club_members").select("status, clubs(id, name, slug, status, created_by)").eq("user_id", userId),
    s.from("club_admins").select("club_id, clubs(id, name, slug, status, created_by)").eq("user_id", userId),
    s.from("players").select("id").eq("user_id", userId).maybeSingle(),
  ]);
  type C = { id: string; name: string; slug: string; status: ClubStatus; created_by: string | null };
  const out = new Map<string, C & { invited: boolean; admin: boolean }>();
  for (const r of (rows ?? []) as unknown as { status: string; clubs: C | null }[]) {
    if (r.clubs) out.set(r.clubs.id, { ...r.clubs, invited: r.status === "invited", admin: false });
  }
  for (const r of (adm ?? []) as unknown as { clubs: C | null }[]) {
    if (r.clubs) out.set(r.clubs.id, { ...(out.get(r.clubs.id) ?? { ...r.clubs, invited: false }), admin: true });
  }
  // Chi gioca in un circuito di un club ne fa parte, anche senza invito.
  if (me) {
    const { data: played } = await s.from("championship_players").select("championships!inner(club_id, clubs!inner(id, name, slug, status, created_by))")
      .eq("player_id", me.id as string).not("championships.club_id", "is", null);
    for (const r of (played ?? []) as unknown as { championships: { clubs: C } }[]) {
      const c = r.championships.clubs;
      if (c.status !== "suspended" && !out.has(c.id)) out.set(c.id, { ...c, invited: false, admin: false });
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, "it"));
}

/**
 * Chi può gestire un club: il proprietario del sito o un amministratore del club.
 * Gli altri tornano all'amministrazione. Restituisce anche se è il proprietario.
 */
export async function requireClubManager(clubId: string): Promise<{ userId: string; owner: boolean }> {
  const { requireAdmin } = await import("./auth");
  const { redirect } = await import("next/navigation");
  const admin = await requireAdmin();
  if (admin.role === "owner") return { userId: admin.userId, owner: true };
  const { data } = await svc().from("club_admins").select("user_id").eq("club_id", clubId).eq("user_id", admin.userId).maybeSingle();
  if (!data) redirect("/admin");
  return { userId: admin.userId, owner: false };
}

export type CircuitCard = { id: string; name: string; players: number; live: number };

/** Circuiti di un club con quanti giocatori e quanti tornei in corso hanno (per le schede). */
export async function clubCircuitCards(clubId: string): Promise<CircuitCard[]> {
  const s = svc();
  const { data: circuits } = await s.from("championships").select("id, name").eq("club_id", clubId).order("name");
  if (!circuits?.length) return [];
  const ids = circuits.map((c) => c.id as string);
  const [{ data: players }, { data: tournaments }] = await Promise.all([
    s.from("championship_players").select("championship_id").in("championship_id", ids),
    s.from("tournaments").select("championship_id, status").in("championship_id", ids).in("status", ["groups", "knockout"]),
  ]);
  const count = (rows: { championship_id: unknown }[] | null, id: string) => (rows ?? []).filter((r) => r.championship_id === id).length;
  return circuits.map((c) => ({ id: c.id as string, name: c.name as string, players: count(players, c.id as string), live: count(tournaments, c.id as string) }));
}

export type ClubRoster = {
  members: { userId: string; name: string }[];
  players: { userId: string; name: string }[];
  invited: { userId: string; name: string }[];
};

/** Chi fa parte del club: membri, giocatori dei suoi circuiti (non membri) e invitati che non hanno ancora risposto. */
export async function clubRoster(clubId: string): Promise<ClubRoster> {
  const s = svc();
  const [{ data: rows }, { data: circuits }] = await Promise.all([
    s.from("club_members").select("user_id, status").eq("club_id", clubId),
    s.from("championships").select("id").eq("club_id", clubId),
  ]);
  const memberIds = new Set((rows ?? []).filter((r) => r.status === "member").map((r) => r.user_id as string));
  const invitedIds = new Set((rows ?? []).filter((r) => r.status === "invited").map((r) => r.user_id as string));
  const playerIds = new Set<string>();
  if (circuits?.length) {
    const { data: pl } = await s.from("championship_players").select("players!inner(user_id)")
      .in("championship_id", circuits.map((c) => c.id as string)).not("players.user_id", "is", null);
    for (const p of (pl ?? []) as unknown as { players: { user_id: string } }[]) {
      if (!memberIds.has(p.players.user_id)) playerIds.add(p.players.user_id);
    }
  }
  const all = [...memberIds, ...invitedIds, ...playerIds];
  const { data: names } = all.length ? await s.from("players").select("user_id, full_name").in("user_id", all) : { data: [] };
  const nameOf = new Map((names ?? []).map((n) => [n.user_id as string, n.full_name as string]));
  const list = (ids: Set<string>) => [...ids].map((userId) => ({ userId, name: nameOf.get(userId) ?? "?" }))
    .sort((a, b) => a.name.localeCompare(b.name, "it"));
  return { members: list(memberIds), players: list(playerIds), invited: list(invitedIds) };
}
