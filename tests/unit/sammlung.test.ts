import { describe, expect, it } from "vitest";

import { dayLabel, describeNotification, groupByDay, notificationsHref, parseNotificationsPage, postQuote, type NotificationPost, type NotificationSource } from "@/components/notifications/logic";
import {
  buildOptions,
  chooseKind,
  cleanQuery,
  isPaletteShortcut,
  moveActive,
  parseSearchKind,
  parseSearchOffset,
  parseSuggestions,
  queryState,
  resultAnnouncement,
  searchHref,
  splitTitleSegments,
} from "@/components/search/logic";

const key = (over: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) => ({ key: "k", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over });

describe("Suche: Adresse und Eingabe", () => {
  it("unterscheidet leer, zu kurz und suchbar", () => {
    expect(queryState("")).toBe("empty");
    expect(queryState("   ")).toBe("empty");
    expect(queryState("z")).toBe("short");
    expect(queryState("?!")).toBe("short");
    expect(queryState("a b")).toBe("ok");
    expect(queryState("Zeit")).toBe("ok");
  });

  it("kürzt die Eingabe und zieht Leerraum zusammen", () => {
    expect(cleanQuery("  viel   Raum ")).toBe("viel Raum");
    expect(Array.from(cleanQuery("x".repeat(300))).length).toBe(100);
    expect(cleanQuery(undefined)).toBe("");
  });

  it("liest Art und Cursor nur in gültiger Form", () => {
    expect(parseSearchKind("koepfe")).toBe("koepfe");
    expect(parseSearchKind("alles")).toBeNull();
    expect(parseSearchOffset("40")).toBe(40);
    expect(parseSearchOffset("47")).toBe(40);
    expect(parseSearchOffset("-1")).toBe(0);
    expect(parseSearchOffset("99999")).toBe(180);
    expect(parseSearchOffset("abc")).toBe(0);
  });

  it("baut Adressen der Suchseite", () => {
    expect(searchHref("")).toBe("/suche");
    expect(searchHref("Zeit & Raum", "themen")).toBe("/suche?q=Zeit+%26+Raum&art=themen");
    expect(searchHref("zeit", "beitraege", "20")).toBe("/suche?q=zeit&art=beitraege&vor=20");
  });

  it("wählt ohne Vorgabe die erste Art mit Treffern", () => {
    expect(chooseKind(null, { beitraege: 0, themen: 0, koepfe: 2 })).toBe("koepfe");
    expect(chooseKind(null, { beitraege: 3, themen: 1, koepfe: 2 })).toBe("beitraege");
    expect(chooseKind(null, { beitraege: 0, themen: 0, koepfe: 0 })).toBe("beitraege");
    expect(chooseKind("themen", { beitraege: 3, themen: 0, koepfe: 0 })).toBe("themen");
  });

  it("trennt Titel und Untertitel in den markierten Abschnitten", () => {
    const segments = [
      { text: "Die Maschine ", hit: false },
      { text: "zweifelt", hit: true },
      { text: " nicht – Sprachmodelle ", hit: false },
      { text: "zweifeln", hit: true },
      { text: " nie.", hit: false },
    ];
    const split = splitTitleSegments(segments, "Die Maschine zweifelt nicht");
    expect(split.title.map((part) => part.text).join("")).toBe("Die Maschine zweifelt nicht");
    expect(split.title.filter((part) => part.hit).map((part) => part.text)).toEqual(["zweifelt"]);
    expect(split.rest.map((part) => part.text).join("")).toBe("Sprachmodelle zweifeln nie.");
    expect(splitTitleSegments(segments, "Ein anderer Titel").rest).toEqual([]);
    expect(splitTitleSegments([{ text: "Nur Titel", hit: false }], "Nur Titel").rest).toEqual([]);
  });
});

describe("Schnellsuche", () => {
  const answer = {
    query: "zeit",
    items: [
      { type: "topic", id: "t1", label: "Zeit", href: "/themen/zeit", hue: 30 },
      { type: "person", id: "u1", label: "Helene Brandt", detail: "@helenebrandt", href: "/koepfe/helenebrandt", avatarVersion: null },
      { type: "post", id: "p1", kind: "essay", label: "Was die Frist macht", detail: "Emil Varga", href: "/essay/frist" },
      { type: "post", id: "p2", kind: "text", label: "Fremd", detail: "x", href: "https://example.org/" },
      { type: "post", id: "p3", kind: "text", label: "Fremd", detail: "x", href: "//example.org/" },
      { type: "unbekannt", id: "x", label: "x", href: "/x" },
      null,
    ],
  };

  it("liest Vorschläge und verwirft Unerwartetes und fremde Adressen", () => {
    const parsed = parseSuggestions(answer);
    expect(parsed?.items.map((item) => item.id)).toEqual(["t1", "u1", "p1"]);
    expect(parseSuggestions({ error: "zu viele" })).toBeNull();
    expect(parseSuggestions("kaputt")).toBeNull();
  });

  it("zeigt ohne Eingabe die Ziele, Mitgliedern mehr als Gästen", () => {
    expect(buildOptions("", [], false).map((option) => option.href)).toEqual(["/", "/themen", "/koepfe"]);
    expect(buildOptions("", [], true).map((option) => option.href)).toContain("/bibliothek");
    expect(buildOptions("z", [], true)).toEqual([]);
  });

  it("hängt „Alle Ergebnisse“ an die Vorschläge", () => {
    const options = buildOptions(" zeit ", parseSuggestions(answer)?.items ?? [], false);
    expect(options.map((option) => option.tag)).toEqual(["Thema", "Kopf", "Essay", "Suche"]);
    expect(options.at(-1)).toMatchObject({ type: "all", label: "Alle Ergebnisse für „zeit“", href: "/suche?q=zeit" });
    expect(buildOptions("zeit", [], false)).toHaveLength(1);
  });

  it("wandert mit den Pfeiltasten im Kreis", () => {
    expect(moveActive(0, 3, 1)).toBe(1);
    expect(moveActive(2, 3, 1)).toBe(0);
    expect(moveActive(0, 3, -1)).toBe(2);
    expect(moveActive(-1, 3, -1)).toBe(2);
    expect(moveActive(0, 0, 1)).toBe(-1);
  });

  it("erkennt die Kürzel", () => {
    expect(isPaletteShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isPaletteShortcut(key({ ctrlKey: true, key: "K" }), false)).toBe(true);
    expect(isPaletteShortcut(key({ ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isPaletteShortcut(key({}), false)).toBe(false);
    expect(isPaletteShortcut(key({ key: "/" }), false)).toBe(true);
    expect(isPaletteShortcut(key({ key: "/" }), true)).toBe(false);
  });

  it("sagt an, was gefunden wurde", () => {
    expect(resultAnnouncement("zeit", 3)).toBe("3 Vorschläge.");
    expect(resultAnnouncement("zeit", 1)).toBe("1 Vorschlag.");
    expect(resultAnnouncement("zeit", 0)).toContain("Keine Vorschläge für „zeit“");
    expect(resultAnnouncement("z", 0)).toBe("");
  });
});

describe("Mitteilungen", () => {
  const now = Date.UTC(2026, 11, 21, 12, 0, 0);
  const actor = { id: "u2", username: "jonas", displayName: "Jonas Okafor", avatarVersion: null };
  const source = (over: Partial<NotificationSource>): NotificationSource => ({ id: "n1", type: "follow", createdAt: now - 60_000, read: false, postId: null, actor, ...over });
  const post = (over: Partial<NotificationPost> = {}): NotificationPost => ({ id: "p1", kind: "text", body: "Ein Gedanke über die Zeit.", isReply: false, href: "/t/p1", hiddenReason: null, essay: null, ...over });

  it("beschreibt Folgen, Resonanz, Antwort und Replik", () => {
    expect(describeNotification(source({}), null, now)).toMatchObject({ lead: "Jonas Okafor", text: "folgt dir jetzt.", href: "/koepfe/jonas", unread: true, note: null });
    expect(describeNotification(source({ type: "resonance", postId: "p1" }), post(), now)).toMatchObject({ text: "hat deiner Thinkle Resonanz gegeben.", quote: "Ein Gedanke über die Zeit.", href: "/t/p1" });
    expect(describeNotification(source({ type: "resonance", postId: "p1" }), post({ kind: "essay", essay: { title: "Über die Frist" }, href: "/essay/frist" }), now)).toMatchObject({ text: "hat deinem Essay Resonanz gegeben.", quote: "Über die Frist" });
    expect(describeNotification(source({ type: "reply", postId: "p1" }), post({ isReply: true }), now).text).toBe("hat dir geantwortet.");
    expect(describeNotification(source({ type: "replik", postId: "p1" }), post({ kind: "essay", isReply: true, essay: { title: "Widerspruch" } }), now)).toMatchObject({ text: "hat dir mit einer Replik geantwortet.", quote: "Widerspruch" });
  });

  it("führt den KI-Beitrag zum Anker und nennt den Grund einer Ausblendung", () => {
    expect(describeNotification(source({ type: "agent_draft", actor: null, postId: "p1" }), post(), now)).toMatchObject({ lead: "", text: "Ein KI-Beitrag wartet auf deine Freigabe.", href: "/t/p1#ki", actor: null });
    expect(describeNotification(source({ type: "hidden", actor: null, postId: "p1" }), post({ hiddenReason: "Beleidigung" }), now)).toMatchObject({ text: "Dein Beitrag wurde ausgeblendet.", quote: "Grund: Beleidigung", href: "/t/p1" });
  });

  it("bleibt ganz, wenn Beitrag oder Konto fehlen", () => {
    const gone = describeNotification(source({ type: "resonance", postId: null }), null, now);
    expect(gone).toMatchObject({ text: "hat einem deiner Beiträge Resonanz gegeben.", href: null, quote: null, note: "Der Beitrag ist nicht mehr zu sehen." });
    expect(describeNotification(source({ type: "reply", actor: null }), null, now)).toMatchObject({ lead: "Jemand", href: null });
    expect(describeNotification(source({ actor: null }), null, now).href).toBeNull();
    expect(describeNotification(source({ read: true }), null, now).unread).toBe(false);
  });

  it("nennt Aufnahmen ohne Text beim Namen", () => {
    expect(postQuote(post({ kind: "audio", body: "" }))).toBe("Audio ohne Beschreibung");
    expect(postQuote(post({ body: "" }))).toBeNull();
    expect(postQuote(post({ body: "wort ".repeat(80) }))?.endsWith("…")).toBe(true);
  });

  it("fasst nach Tagen zusammen: Heute, Gestern, Datum", () => {
    const day = 24 * 60 * 60 * 1000;
    const groups = groupByDay([{ createdAt: now - 1000 }, { createdAt: now - 2000 }, { createdAt: now - day }, { createdAt: now - 5 * day }], now);
    expect(groups.map((group) => group.label)).toEqual(["Heute", "Gestern", "16. Dezember 2026"]);
    expect(groups[0]?.entries).toHaveLength(2);
    expect(groupByDay([], now)).toEqual([]);
  });

  it("nennt den Kalendertag davor „Gestern“ – auch an den Tagen der Zeitumstellung", () => {
    // Herbst: Sonntag, der 25. Oktober 2026, hat 25 Stunden. „Jetzt minus 24 Stunden“ wäre noch Sonntag.
    const sundayNight = Date.parse("2026-10-25T23:30:00+01:00");
    expect(dayLabel(Date.parse("2026-10-24T22:00:00+02:00"), sundayNight)).toBe("Gestern");
    expect(dayLabel(Date.parse("2026-10-25T00:10:00+02:00"), sundayNight)).toBe("Heute");
    expect(dayLabel(Date.parse("2026-10-23T22:00:00+02:00"), sundayNight)).toBe("23. Oktober 2026");
    // Frühjahr: Sonntag, der 29. März 2026, hat 23 Stunden.
    const mondayEarly = Date.parse("2026-03-30T00:20:00+02:00");
    expect(dayLabel(Date.parse("2026-03-29T00:30:00+01:00"), mondayEarly)).toBe("Gestern");
    expect(dayLabel(Date.parse("2026-03-28T23:50:00+01:00"), mondayEarly)).toBe("28. März 2026");
  });

  it("liest die Seite von „Mehr laden“", () => {
    expect(parseNotificationsPage(undefined)).toBe(1);
    expect(parseNotificationsPage("3")).toBe(3);
    expect(parseNotificationsPage("0")).toBe(1);
    expect(parseNotificationsPage("999")).toBe(10);
    expect(parseNotificationsPage("x")).toBe(1);
    expect(notificationsHref(1)).toBe("/mitteilungen");
    expect(notificationsHref(2)).toBe("/mitteilungen?seite=2");
  });
});
