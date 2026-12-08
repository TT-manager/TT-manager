/**
 * Sfide singole fuori torneo tra due giocatori della stessa lega.
 *
 * pending → (l'avversario accetta) accepted → (uno dei due inserisce il risultato) reported
 *   → (l'altro conferma) confirmed  |  (l'altro contesta) disputed → decide un amministratore.
 * Una sfida pending o accepted che resta ferma troppo a lungo scade.
 * Un risultato inserito e non confermato né contestato entro AUTO_CONFIRM_DAYS si conferma da solo
 * (lo fa l'attività giornaliera); a metà strada l'avversario riceve un promemoria.
 */
export type ChallengeStatus = "pending" | "accepted" | "declined" | "cancelled" | "reported" | "confirmed" | "disputed";

/** Giorni dopo i quali una sfida non accettata scade. */
export const PENDING_DAYS = 7;
/** Giorni dopo i quali una sfida accettata ma senza risultato scade. */
export const ACCEPTED_DAYS = 15;
/** Giorni dopo i quali un risultato inserito e mai confermato (né contestato) si conferma da solo. */
export const AUTO_CONFIRM_DAYS = 3;
/** Ora (UTC) dell'attività giornaliera che conferma i risultati e manda i promemoria: deve coincidere con vercel.json. */
export const DAILY_RUN_UTC = { hour: 4, minute: 17 };
export const CHALLENGE_BEST_OF = [1, 3, 5, 7] as const;

const DAY = 24 * 60 * 60 * 1000;

/** Vero se la sfida è scaduta (calcolato al momento: nel database resta pending/accepted). */
export function isExpired(c: { status: string; created_at: string }, now = Date.now()) {
  const age = now - new Date(c.created_at).getTime();
  return (c.status === "pending" && age > PENDING_DAYS * DAY) || (c.status === "accepted" && age > ACCEPTED_DAYS * DAY);
}

/** Giorno (YYYY-MM-DD) in ora italiana. */
export const romeDay = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

/** Lunedì (YYYY-MM-DD, ora italiana) della settimana in cui cade `iso`. */
export function romeWeek(iso: string) {
  const d = new Date(`${romeDay(iso)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * Una sfida appena confermata vale per la classifica? Solo se le sfide sono attive e,
 * con un limite settimanale, se tra gli stessi due giocatori non se ne contano già abbastanza
 * nella stessa settimana (le altre restano amichevoli).
 */
export function countsForRanking(
  settings: { enabled: boolean; perWeek: number },
  playedAt: string,
  rankedSameWeekPair: { played_at: string }[],
) {
  if (!settings.enabled) return false;
  if (settings.perWeek === 0) return true;
  const week = romeWeek(playedAt);
  return rankedSameWeekPair.filter((c) => romeWeek(c.played_at) === week).length < settings.perWeek;
}

/** Giorni che restano prima che una sfida pending/accepted scada (almeno 1). */
export function daysLeft(c: { status: string; created_at: string }, now = Date.now()) {
  return Math.max(1, Math.ceil((expiresAt(c) - now) / DAY));
}

/** Giorni per cui chi ha lanciato una sfida vede che è stata rifiutata, annullata o è scaduta. */
export const NOTICE_DAYS = 7;

/** Momento in cui una sfida pending/accepted scade (ms). */
export const expiresAt = (c: { status: string; created_at: string }) =>
  new Date(c.created_at).getTime() + (c.status === "pending" ? PENDING_DAYS : ACCEPTED_DAYS) * DAY;

/** Sfida scaduta da poco (entro NOTICE_DAYS): se ne avvisano i giocatori. */
export function recentlyExpired(c: { status: string; created_at: string }, now = Date.now()) {
  return isExpired(c, now) && now - expiresAt(c) <= NOTICE_DAYS * DAY;
}

/** Rifiutata o annullata da poco (entro NOTICE_DAYS). */
export const recentlyClosed = (c: { updated_at: string }, now = Date.now()) =>
  now - new Date(c.updated_at).getTime() <= NOTICE_DAYS * DAY;

/** Prima esecuzione dell'attività giornaliera alle `at` o dopo (ms). */
function nextDailyRun(at: number) {
  const d = new Date(at);
  const run = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), DAILY_RUN_UTC.hour, DAILY_RUN_UTC.minute);
  return run >= at ? run : run + DAY;
}

/**
 * Quando un risultato inserito (status reported) si conferma da solo: alla prima attività giornaliera
 * dopo AUTO_CONFIRM_DAYS dall'ultimo inserimento o correzione (updated_at).
 */
export const autoConfirmAt = (c: { updated_at: string }) =>
  nextDailyRun(new Date(c.updated_at).getTime() + AUTO_CONFIRM_DAYS * DAY);

/** Il risultato va confermato d'ufficio adesso? (un minuto di margine per l'orario dell'attività) */
export const autoConfirmDue = (c: { status: string; updated_at: string }, now = Date.now()) =>
  c.status === "reported" && now - new Date(c.updated_at).getTime() >= AUTO_CONFIRM_DAYS * DAY - 60_000;

/**
 * Promemoria all'avversario: una volta sola, nella prima attività giornaliera passato un giorno dall'inserimento
 * (finestra di un giorno, perché l'attività gira una volta al giorno).
 */
export function reminderDue(c: { status: string; updated_at: string }, now = Date.now()) {
  const age = now - new Date(c.updated_at).getTime();
  return c.status === "reported" && age >= DAY && age < 2 * DAY && !autoConfirmDue(c, now);
}

/** Giorni che mancano alla conferma automatica (almeno 1: «entro domani»). */
export const autoConfirmDaysLeft = (c: { updated_at: string }, now = Date.now()) =>
  Math.max(1, Math.ceil((autoConfirmAt(c) - now) / DAY));
