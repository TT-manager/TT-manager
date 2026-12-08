import { describe, expect, it } from "vitest";
import { autoConfirmAt, autoConfirmDaysLeft, autoConfirmDue, countsForRanking, isExpired, reminderDue, recentlyClosed, recentlyExpired, romeDay, romeWeek } from "./challenges";

describe("settimana delle sfide (ora italiana)", () => {
  it("parte dal lunedì", () => {
    expect(romeWeek("2026-11-14T10:00:00Z")).toBe("2026-11-09"); // sabato
    expect(romeWeek("2026-11-09T10:00:00Z")).toBe("2026-11-09"); // lunedì
    expect(romeWeek("2026-11-15T20:00:00Z")).toBe("2026-11-09"); // domenica sera
  });
  it("domenica alle 23:30 UTC in Italia è già lunedì", () => {
    expect(romeDay("2026-11-15T23:30:00Z")).toBe("2026-11-16");
    expect(romeWeek("2026-11-15T23:30:00Z")).toBe("2026-11-16");
  });
});

describe("limite settimanale", () => {
  const on = { enabled: true, perWeek: 1 };
  it("la prima della settimana vale, la seconda è amichevole", () => {
    expect(countsForRanking(on, "2026-11-14T10:00:00Z", [])).toBe(true);
    expect(countsForRanking(on, "2026-11-14T10:00:00Z", [{ played_at: "2026-11-10T10:00:00Z" }])).toBe(false);
    expect(countsForRanking(on, "2026-11-17T10:00:00Z", [{ played_at: "2026-11-10T10:00:00Z" }])).toBe(true);
  });
  it("con più sfide a settimana o senza limite", () => {
    const two = [{ played_at: "2026-11-10T10:00:00Z" }];
    expect(countsForRanking({ enabled: true, perWeek: 2 }, "2026-11-14T10:00:00Z", two)).toBe(true);
    expect(countsForRanking({ enabled: true, perWeek: 0 }, "2026-11-14T10:00:00Z", [...two, ...two, ...two])).toBe(true);
  });
  it("con le sfide spente non vale mai", () => {
    expect(countsForRanking({ enabled: false, perWeek: 0 }, "2026-11-14T10:00:00Z", [])).toBe(false);
  });
});

describe("scadenza", () => {
  const now = new Date("2026-11-20T12:00:00Z").getTime();
  it("in attesa dopo 7 giorni, accettata dopo 15", () => {
    expect(isExpired({ status: "pending", created_at: "2026-11-12T12:00:00Z" }, now)).toBe(true);
    expect(isExpired({ status: "pending", created_at: "2026-11-14T12:00:00Z" }, now)).toBe(false);
    expect(isExpired({ status: "accepted", created_at: "2026-11-06T12:00:00Z" }, now)).toBe(false);
    expect(isExpired({ status: "accepted", created_at: "2026-11-04T12:00:00Z" }, now)).toBe(true);
    expect(isExpired({ status: "reported", created_at: "2026-01-01T12:00:00Z" }, now)).toBe(false);
  });
});

describe("avvisi di sfide chiuse", () => {
  const now = new Date("2026-11-20T12:00:00Z").getTime();
  it("una sfida scaduta resta visibile per una settimana", () => {
    expect(recentlyExpired({ status: "pending", created_at: "2026-11-12T12:00:00Z" }, now)).toBe(true);  // scaduta il 19
    expect(recentlyExpired({ status: "pending", created_at: "2026-11-01T12:00:00Z" }, now)).toBe(false); // scaduta l'8
    expect(recentlyExpired({ status: "pending", created_at: "2026-11-18T12:00:00Z" }, now)).toBe(false); // non scaduta
  });
  it("rifiutata o annullata: visibile per una settimana", () => {
    expect(recentlyClosed({ updated_at: "2026-11-15T12:00:00Z" }, now)).toBe(true);
    expect(recentlyClosed({ updated_at: "2026-11-10T12:00:00Z" }, now)).toBe(false);
  });
});

describe("conferma automatica dei risultati", () => {
  const reported = (updated_at: string) => ({ status: "reported", updated_at });
  // L'attività giornaliera gira alle 04:17 UTC.
  const run = (day: string) => new Date(`${day}T04:17:00Z`).getTime();

  it("si conferma alla prima attività dopo 3 giorni", () => {
    const c = reported("2026-12-01T10:00:00Z");
    expect(new Date(autoConfirmAt(c)).toISOString()).toBe("2026-12-05T04:17:00.000Z");
    expect(autoConfirmDue(c, run("2026-12-04"))).toBe(false);
    expect(autoConfirmDue(c, run("2026-12-05"))).toBe(true);
  });

  it("il promemoria parte una volta sola, il giorno dopo", () => {
    const c = reported("2026-12-01T10:00:00Z");
    const sent = ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"].filter((d) => reminderDue(c, run(d)));
    expect(sent).toEqual(["2026-12-03"]);
    const early = reported("2026-12-01T03:00:00Z");
    expect(["2026-12-02", "2026-12-03", "2026-12-04"].filter((d) => reminderDue(early, run(d)))).toEqual(["2026-12-02"]);
  });

  it("solo i risultati in attesa di conferma", () => {
    expect(autoConfirmDue({ status: "disputed", updated_at: "2026-11-01T10:00:00Z" })).toBe(false);
    expect(reminderDue({ status: "confirmed", updated_at: "2026-11-01T10:00:00Z" }, run("2026-11-02"))).toBe(false);
  });

  it("giorni che mancano, mai meno di uno", () => {
    const c = reported("2026-12-01T10:00:00Z");
    expect(autoConfirmDaysLeft(c, new Date("2026-12-01T10:00:00Z").getTime())).toBe(4);
    expect(autoConfirmDaysLeft(c, new Date("2026-12-05T04:00:00Z").getTime())).toBe(1);
  });
});
