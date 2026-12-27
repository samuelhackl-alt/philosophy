import { describe, expect, it } from "vitest";

import { ADMIN_AREAS, adminHref, adminTitle, joinList, openReportsLead, parseAdminQuery, removeSummaryText, seedSummaryText } from "@/components/admin/params";
import { scrollToShow } from "@/components/ui/tabs-scroll";

describe("Adressen der Moderation", () => {
  it("fällt bei unbekannten Angaben auf die Voreinstellung zurück", () => {
    expect(parseAdminQuery({})).toEqual({ area: "meldungen", queue: "offen", cursor: null, q: "", accountStatus: "alle", page: 1 });
    expect(parseAdminQuery({ bereich: "geheim", status: "x", ab: "'; drop", seite: "-3" })).toMatchObject({ area: "meldungen", queue: "offen", cursor: null, page: 1 });
  });

  it("liest Bereich, Stand, Cursor, Suchwort und Seite", () => {
    expect(parseAdminQuery({ bereich: "konten", q: "  helene ", status: "gesperrt", seite: "3" })).toMatchObject({ area: "konten", q: "helene", accountStatus: "gesperrt", page: 3 });
    expect(parseAdminQuery({ status: "erledigt", ab: "1766275200000_abc123def4" })).toMatchObject({ queue: "erledigt", cursor: "1766275200000_abc123def4" });
    expect(parseAdminQuery({ bereich: ["themen", "konten"] }).area).toBe("themen");
    expect(parseAdminQuery({ q: "x".repeat(200) }).q).toHaveLength(80);
  });

  it("baut Adressen ohne leere Angaben und Voreinstellungen", () => {
    expect(adminHref("meldungen")).toBe("/admin");
    expect(adminHref("meldungen", { status: "offen" })).toBe("/admin");
    expect(adminHref("meldungen", { status: "erledigt", ab: "12_abcdef" })).toBe("/admin?status=erledigt&ab=12_abcdef");
    expect(adminHref("konten", { q: "ada s", status: "alle", seite: 1 })).toBe("/admin?bereich=konten&q=ada+s");
    expect(adminHref("konten", { status: "gesperrt", seite: 2 })).toBe("/admin?bereich=konten&status=gesperrt&seite=2");
  });

  it("liest zurück, was es gebaut hat", () => {
    const href = adminHref("konten", { q: "müller", status: "aktiv", seite: 4 });
    const params = Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(parseAdminQuery(params)).toMatchObject({ area: "konten", q: "müller", accountStatus: "aktiv", page: 4 });
  });
});

describe("Texte der Moderation", () => {
  it("nennt die Zahl der offenen Meldungen", () => {
    expect(openReportsLead(0)).toBe("Keine offenen Meldungen.");
    expect(openReportsLead(1)).toBe("1 offene Meldung wartet auf eine Entscheidung.");
    expect(openReportsLead(3)).toBe("3 offene Meldungen warten auf eine Entscheidung.");
  });

  it("verbindet Aufzählungen mit „und“", () => {
    expect(joinList([])).toBe("");
    expect(joinList(["a"])).toBe("a");
    expect(joinList(["a", "b", "c"])).toBe("a, b und c");
  });

  it("fasst das Einspielen zusammen", () => {
    const tally = (total: number, created: number) => ({ total, created });
    const nothing = seedSummaryText({ people: tally(14, 0), thinkles: tally(75, 0), agentPosts: tally(3, 0), essays: tally(8, 0), skipped: [] });
    expect(nothing).toContain("schon vollständig vorhanden");
    const some = seedSummaryText({ people: tally(14, 14), thinkles: tally(75, 75), agentPosts: tally(3, 0), essays: tally(8, 1), skipped: ["eine Antwort"] });
    expect(some).toMatch(/^Eingespielt: 14\sBeispielprofile, 75\sThinkles und 1\sEssay\./);
    expect(some).not.toContain("KI-Beitr");
    expect(some).toContain("Übersprungen: eine Antwort.");
  });

  it("sagt, wenn überarbeitete Beispieltexte nachgezogen wurden – auch wenn sonst nichts neu ist", () => {
    const tally = (total: number, created: number) => ({ total, created });
    const onlyRevised = seedSummaryText({ people: tally(14, 0), thinkles: tally(88, 0), agentPosts: tally(3, 0), essays: tally(8, 0), revised: 4, skipped: [] });
    expect(onlyRevised).not.toContain("nichts verändert");
    expect(onlyRevised).toMatch(/Auf den neuen Stand gebracht: 4\sBeispieltexte\.$/);
    const both = seedSummaryText({ people: tally(14, 0), thinkles: tally(88, 13), agentPosts: tally(3, 0), essays: tally(8, 0), revised: 1, skipped: [] });
    expect(both).toMatch(/^Eingespielt: 13\sThinkles\./);
    expect(both).toMatch(/Auf den neuen Stand gebracht: 1\sBeispieltext\.$/);
  });

  it("fasst das Entfernen zusammen", () => {
    expect(removeSummaryText({ people: 0, thinkles: 0, essays: 0 })).toContain("keine Beispielinhalte");
    expect(removeSummaryText({ people: 14, thinkles: 78, essays: 8 })).toMatch(/^Entfernt: 14\sBeispielprofile, 78\sThinkles und 8\sEssays –/);
  });
});

describe("Reiter in einer schmalen Reihe (Moderation am kleinen Telefon)", () => {
  // Fünf Reiter, zusammen 404 px breit, in einer 320 px breiten Reihe (iPhone SE): „Betrieb“ liegt bei 341–388.
  const row = { viewport: 320, content: 404 };

  it("rollt den gewählten Reiter ins Bild, wenn er außerhalb liegt", () => {
    const left = scrollToShow({ ...row, start: 341, size: 47 });
    expect(left).toBe(84);
    // Danach steht er ganz im sichtbaren Ausschnitt.
    expect(341 - left).toBeGreaterThanOrEqual(0);
    expect(341 + 47 - left).toBeLessThanOrEqual(320);
  });

  it("stellt einen Reiter in der Mitte der Reihe mittig", () => {
    expect(scrollToShow({ viewport: 320, content: 800, start: 400, size: 60 })).toBe(270);
  });

  it("rollt nicht über die Enden hinaus und nicht, wenn alles Platz hat", () => {
    expect(scrollToShow({ ...row, start: 16, size: 90 })).toBe(0);
    expect(scrollToShow({ viewport: 393, content: 393, start: 300, size: 47 })).toBe(0);
    expect(scrollToShow({ viewport: 1440, content: 404, start: 341, size: 47 })).toBe(0);
  });
});

describe("Titel der Moderation", () => {
  it("nennt den Bereich zuerst – jeder der fünf Bereiche hat seinen eigenen Titel", () => {
    expect(adminTitle("meldungen")).toBe("Meldungen – Moderation");
    expect(adminTitle("betrieb")).toBe("Betrieb – Moderation");
    expect(new Set(ADMIN_AREAS.map(adminTitle)).size).toBe(ADMIN_AREAS.length);
  });
});
