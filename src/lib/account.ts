import "server-only";
import { recomputeChampionship } from "./closing";
import { redirect } from "next/navigation";
import { hasServiceKey } from "./organizer";
import { createServiceClient } from "./supabase/admin";
import { createServerSupabase } from "./supabase/server";
import { tr } from "@/i18n/server";
import { accountLibText } from "@/i18n/dict/account-clubs";

export type Account = {
  userId: string; email: string; isAdmin: boolean;
  /** Amministratore che non gioca: niente funzioni da giocatore, la sua scheda è nascosta. */
  adminOnly: boolean;
  player: { id: string; full_name: string; club: string | null; club_id: string | null; avatar_path: string | null };
};

/** Utente collegato con la sua scheda giocatore (creata al primo accesso), oppure null. */
export async function getAccount(): Promise<Account | null> {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub || !hasServiceKey()) return null;
  const userId = claims.sub, email = String(claims.email ?? "");
  const meta = (claims.user_metadata ?? {}) as { full_name?: unknown };
  const { data: admin } = await supabase.from("admins").select("role, admin_only").eq("user_id", userId).maybeSingle();
  const adminOnly = Boolean(admin?.admin_only);
  const player = await ensurePlayer(userId, typeof meta.full_name === "string" ? meta.full_name : "", email, adminOnly);
  return { userId, email, isAdmin: Boolean(admin), adminOnly, player };
}

export async function requireAccount(next: string): Promise<Account> {
  const account = await getAccount();
  if (!account) redirect(`/login?next=${encodeURIComponent(next)}`);
  return account;
}

async function ensurePlayer(userId: string, name: string, email: string, adminOnly: boolean) {
  const svc = createServiceClient();
  const find = () => svc.from("players").select("id, full_name, club, club_id, avatar_path").eq("user_id", userId).maybeSingle();
  const { data: found } = await find();
  if (found) return found as Account["player"];
  const fullName = (name.trim() || email.split("@")[0] || "Giocatore").slice(0, 80);
  const { data: created, error } = await svc.from("players")
    .insert({ full_name: fullName, user_id: userId, active: !adminOnly }).select("id, full_name, club, club_id, avatar_path").single();
  if (created) return created as Account["player"];
  if (error?.code === "23505") { const { data: again } = await find(); if (again) return again as Account["player"]; }
  throw new Error("Impossibile creare la scheda giocatore");
}

/** Accetta solo percorsi interni (evita redirect verso altri siti). */
export function safeNext(raw: unknown, fallback = "/") {
  const s = typeof raw === "string" ? raw : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : fallback;
}

/**
 * Inserisce l'utente nella lega. Con `linkPlayerId` l'account viene collegato a un giocatore
 * già presente (es. dai podi passati) invece di usare la sua scheda nuova.
 * Da chiamare solo dopo i controlli (invito valido o approvazione di un gestore).
 */
export async function attachToChampionship(cid: string, userId: string, linkPlayerId: string | null): Promise<{ error?: string }> {
  const svc = createServiceClient();
  const t = await tr(accountLibText);
  const { data: own } = await svc.from("players").select("id").eq("user_id", userId).maybeSingle();
  let playerId = own?.id as string | undefined;
  if (linkPlayerId && linkPlayerId !== playerId) {
    const { data: target } = await svc.from("players").select("id, user_id, full_name").eq("id", linkPlayerId).maybeSingle();
    if (!target) return { error: t.linkTargetGone };
    if (target.user_id) return { error: t.alreadyLinkedOther(target.full_name) };
    if (playerId) {
      const [{ count: inChamp }, { count: played }] = await Promise.all([
        svc.from("championship_players").select("player_id", { count: "exact", head: true }).eq("player_id", playerId),
        svc.from("entry_members").select("player_id", { count: "exact", head: true }).eq("player_id", playerId),
      ]);
      if (inChamp || played) return { error: t.accountHasOtherCard(target.full_name) };
      await svc.from("players").delete().eq("id", playerId);
    }
    const { error } = await svc.from("players").update({ user_id: userId }).eq("id", linkPlayerId).is("user_id", null);
    if (error) return { error: t.linkFailed };
    playerId = linkPlayerId;
  }
  if (!playerId) return { error: t.playerCardMissing };
  const { error } = await svc.from("championship_players")
    .upsert({ championship_id: cid, player_id: playerId }, { onConflict: "championship_id,player_id", ignoreDuplicates: true });
  return error ? { error: t.joinFailed } : {};
}

/**
 * Unisce un doppione: tutto ciò che era della scheda `fromPlayerId` (tornei, sfide, circuiti, albo d'oro,
 * assenze e l'eventuale account) passa alla scheda `toPlayerId`, che resta; l'altra sparisce.
 * Lo storico si somma; le classifiche dei circuiti della scheda che resta vengono ricalcolate.
 * Rifiuta solo se sono chiaramente due persone diverse (due account, stesso torneo, stessa sfida).
 * Da chiamare solo dopo i controlli di chi gestisce la lega.
 */
export async function mergeDuplicate(toPlayerId: string, fromPlayerId: string): Promise<{ error?: string; ok?: string; leagues?: string[] }> {
  const t = await tr(accountLibText);
  if (toPlayerId === fromPlayerId) return { error: t.pickTwoCards };
  const svc = createServiceClient();
  const [{ data: to }, { data: from }] = await Promise.all([
    svc.from("players").select("full_name").eq("id", toPlayerId).maybeSingle(),
    svc.from("players").select("full_name").eq("id", fromPlayerId).maybeSingle(),
  ]);
  if (!to || !from) return { error: t.playerNotFound };
  const { data, error } = await svc.rpc("merge_players", { p_to: toPlayerId, p_from: fromPlayerId });
  if (error) {
    const m = error.message;
    if (m.includes("DUE_ACCOUNT")) return { error: t.bothHaveAccounts(to.full_name, from.full_name) };
    if (m.includes("STESSO_TORNEO")) return { error: t.sameTournament };
    if (m.includes("STESSA_SFIDA")) return { error: t.sameChallenge };
    if (m.includes("SCHEDA_NON_TROVATA")) return { error: t.playerNotFound };
    return { error: t.mergeFailed };
  }
  const leagues = (data ?? []) as string[];
  for (const cid of leagues) await recomputeChampionship(cid);
  return { ok: t.merged(to.full_name), leagues };
}
