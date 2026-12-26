import { describe, expect, it } from "vitest";

import { createDraftStore } from "@/components/compose/drafts";
import {
  afterShareHref,
  applySuggestion,
  checkShare,
  chooseByHand,
  composeHref,
  composeLinkQuery,
  counterAnnouncement,
  countCaption,
  countThought,
  draftKey,
  fitThought,
  initialTopicChoice,
  isPlainClick,
  offeredIds,
  parseComposeQuery,
  preselect,
  toReplyTarget,
} from "@/components/compose/logic";
import { limits } from "@/config/site";

describe("Adresse des Composers", () => {
  it("liest Form, Antwort und Thema", () => {
    expect(parseComposeQuery(new URLSearchParams("art=audio&antwort=abc123XY&thema=technik-ki"))).toEqual({ mode: "audio", replyToId: "abc123XY", topicSlug: "technik-ki" });
    expect(parseComposeQuery({ art: "video" })).toEqual({ mode: "video", replyToId: null, topicSlug: null });
  });

  it("fällt bei Unbekanntem auf Text zurück und übergeht Unförmiges", () => {
    expect(parseComposeQuery({})).toEqual({ mode: "text", replyToId: null, topicSlug: null });
    expect(parseComposeQuery({ art: "essay", antwort: "../../etc", thema: "Über Alles" })).toEqual({ mode: "text", replyToId: null, topicSlug: null });
    expect(parseComposeQuery({ antwort: "x".repeat(41) }).replyToId).toBeNull();
    expect(parseComposeQuery({ thema: "-zeit" }).topicSlug).toBeNull();
  });

  it("nimmt bei mehrfachen Angaben die erste", () => {
    expect(parseComposeQuery({ art: ["video", "audio"], antwort: ["a1", "b2"] })).toMatchObject({ mode: "video", replyToId: "a1" });
  });

  it("baut die Adresse zu einer Absicht und liest sie wieder", () => {
    expect(composeHref()).toBe("/neu");
    expect(composeHref({ mode: "text" })).toBe("/neu");
    const href = composeHref({ mode: "audio", replyToId: "abc", topicSlug: "zeit" });
    expect(href).toBe("/neu?art=audio&antwort=abc&thema=zeit");
    expect(composeLinkQuery(href, "https://thinkle.example/t/xyz")).toEqual({ mode: "audio", replyToId: "abc", topicSlug: "zeit" });
  });

  it("erkennt nur eigene Links auf /neu", () => {
    const base = "https://thinkle.example/themen";
    expect(composeLinkQuery("/neu", base)).toEqual({ mode: "text", replyToId: null, topicSlug: null });
    expect(composeLinkQuery("https://thinkle.example/neu/?art=video", base)?.mode).toBe("video");
    expect(composeLinkQuery("/neues", base)).toBeNull();
    expect(composeLinkQuery("/neu/entwurf", base)).toBeNull();
    expect(composeLinkQuery("https://anderswo.example/neu", base)).toBeNull();
    expect(composeLinkQuery("mailto:jemand@example.org", base)).toBeNull();
    expect(composeLinkQuery("/neu", "keine adresse")).toBeNull();
  });

  it("öffnet das Blatt nur beim einfachen Klick", () => {
    const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
    expect(isPlainClick(click)).toBe(true);
    expect(isPlainClick(click, { target: "_self" })).toBe(true);
    expect(isPlainClick({ ...click, metaKey: true })).toBe(false);
    expect(isPlainClick({ ...click, ctrlKey: true })).toBe(false);
    expect(isPlainClick({ ...click, shiftKey: true })).toBe(false);
    expect(isPlainClick({ ...click, button: 1 })).toBe(false);
    expect(isPlainClick({ ...click, defaultPrevented: true })).toBe(false);
    expect(isPlainClick(click, { target: "_blank" })).toBe(false);
    expect(isPlainClick(click, { download: true })).toBe(false);
  });
});

describe("Antworten", () => {
  const author = { id: "u1", displayName: "Jana Lindqvist", avatarVersion: null };

  it("beschreibt, wem geantwortet wird", () => {
    const target = toReplyTarget({ id: "p1", href: "/t/p1", kind: "text", body: "Fortschritt ist, wenn die Zukunft mehr Möglichkeiten hat als wir.", agentRole: null, essay: null, author });
    expect(target.label).toBe("Antwort an Jana Lindqvist");
    expect(target.excerpt).toBe("Fortschritt ist, wenn die Zukunft mehr Möglichkeiten hat als wir.");
    expect(target.author).toEqual(author);
  });

  it("zeigt bei einem Essay den Titel und kürzt lange Texte", () => {
    const essay = toReplyTarget({ id: "p2", href: "/essay/die-maschine", kind: "essay", body: "Auszug …", agentRole: null, essay: { slug: "die-maschine", title: "Die Maschine zweifelt nicht", subtitle: "", readingMinutes: 5 }, author });
    expect(essay.label).toBe("Antwort auf den Essay von Jana Lindqvist");
    expect(essay.excerpt).toBe("Die Maschine zweifelt nicht");

    const long = toReplyTarget({ id: "p3", href: "/t/p3", kind: "text", body: "Wort ".repeat(80), agentRole: null, essay: null, author });
    expect(long.excerpt.endsWith("…")).toBe(true);
    expect(long.excerpt.length).toBeLessThanOrEqual(124);

    const agent = toReplyTarget({ id: "p4", href: "/t/p4", kind: "text", body: "Eine Rückfrage.", agentRole: "rueckfrage", essay: null, author });
    expect(agent.label).toBe("Antwort auf einen KI-Beitrag, freigegeben von Jana Lindqvist");
  });

  it("führt nach dem Teilen zur Thinkle oder an die Stelle im Gespräch", () => {
    expect(afterShareHref("neu1", null)).toBe("/t/neu1");
    expect(afterShareHref("neu1", { href: "/t/alt9" })).toBe("/t/alt9#beitrag-neu1");
    expect(afterShareHref("neu1", { href: "/essay/die-maschine" })).toBe("/essay/die-maschine#beitrag-neu1");
    expect(draftKey(null)).toBe("neu");
    expect(draftKey("alt9")).toBe("antwort:alt9");
  });
});

describe("Themen-Vorschläge", () => {
  it("wählt vor, was zum Text passt – sonst das zuletzt verwendete Thema", () => {
    expect(preselect({ matched: ["ki", "ethik", "zeit"], own: ["politik"] })).toEqual(["ki", "ethik"]);
    expect(preselect({ matched: [], own: ["politik", "zeit"] })).toEqual(["politik"]);
    expect(preselect({ matched: [], own: [] })).toEqual([]);
    expect(preselect({ matched: ["ki", "ki"], own: [] })).toEqual(["ki"]);
  });

  it("beginnt mit den eigenen Themen und einer Vorauswahl", () => {
    const start = initialTopicChoice({ matched: [], own: ["politik", "zeit", "ethik"] });
    expect(start).toEqual({ offered: ["politik", "zeit", "ethik"], selected: ["politik"], touched: false });
  });

  it("folgt neuen Vorschlägen, solange nichts von Hand gewählt wurde", () => {
    const start = initialTopicChoice({ matched: [], own: ["politik", "zeit"] });
    const next = applySuggestion(start, { matched: ["ki"], own: ["politik", "zeit"] });
    expect(next.selected).toEqual(["ki"]);
    // Angebotenes behält seinen Platz, Neues kommt hinten dazu.
    expect(next.offered).toEqual(["politik", "zeit", "ki"]);
    expect(next.touched).toBe(false);

    // Passt nichts mehr zum Text, fällt die Vorauswahl zurück – und das Thema verschwindet aus dem Angebot.
    const back = applySuggestion(next, { matched: [], own: ["politik", "zeit"] });
    expect(back).toEqual({ offered: ["politik", "zeit"], selected: ["politik"], touched: false });
  });

  it("überschreibt nie, was von Hand gewählt wurde", () => {
    const start = initialTopicChoice({ matched: [], own: ["politik", "zeit"] });
    const picked = chooseByHand(start, ["zeit"]);
    expect(picked).toEqual({ offered: ["politik", "zeit"], selected: ["zeit"], touched: true });

    const next = applySuggestion(picked, { matched: ["ki", "ethik"], own: ["politik", "zeit"] });
    expect(next.selected).toEqual(["zeit"]);
    expect(next.offered).toEqual(["politik", "zeit", "ki", "ethik"]);

    // Auch eine leere Auswahl ist eine Entscheidung.
    const none = chooseByHand(next, []);
    expect(applySuggestion(none, { matched: ["ki"], own: ["politik"] }).selected).toEqual([]);
  });

  it("behält Gewähltes im Angebot, auch wenn es nicht mehr vorgeschlagen wird", () => {
    const picked = chooseByHand(initialTopicChoice({ matched: ["ki"], own: [] }), ["ki", "kunst"]);
    const next = applySuggestion(picked, { matched: [], own: ["politik"] });
    expect(next.selected).toEqual(["ki", "kunst"]);
    expect(next.offered).toEqual(["ki", "kunst", "politik"]);
  });

  it("hält die Grenzen ein", () => {
    const many = { matched: ["a", "b", "c", "d"], own: ["e", "f", "g", "h", "i"] };
    const start = initialTopicChoice(many);
    expect(start.selected.length).toBeLessThanOrEqual(limits.topicsPerPost);
    expect(start.offered).toHaveLength(6);
    expect(chooseByHand(start, ["a", "b", "c", "d", "a"]).selected).toEqual(["a", "b", "c"]);
  });

  it("zählt ein Thema aus der Adresse wie selbst gewählt", () => {
    const start = initialTopicChoice({ matched: [], own: ["politik", "zeit"] }, "kunst");
    expect(start).toEqual({ offered: ["kunst", "politik", "zeit"], selected: ["kunst"], touched: true });
    expect(applySuggestion(start, { matched: ["ki"], own: ["politik", "zeit"] }).selected).toEqual(["kunst"]);
  });

  it("füllt das Angebot mit den ersten Themen der Plattform auf", () => {
    const all = ["a", "b", "c", "d", "e", "f", "g", "h"];
    expect(offeredIds({ offered: [], selected: [], touched: false }, all)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(offeredIds({ offered: ["g", "gibt-es-nicht"], selected: ["g"], touched: false }, all)).toEqual(["g", "a", "b", "c", "d", "e"]);
    expect(offeredIds({ offered: ["h", "g", "f", "e", "d", "c", "b"], selected: [], touched: true }, all)).toEqual(["h", "g", "f", "e", "d", "c", "b"]);
  });
});

describe("Zählen und Teilen", () => {
  it("zählt wie der Server: gesäubert, sichtbare Zeichen", () => {
    expect(countThought("   ")).toMatchObject({ used: 0, empty: true, show: false, over: false });
    expect(countThought("  Hallo  \n\n\n\nWelt ")).toMatchObject({ used: 11, empty: false });
    expect(countThought("👩‍👩‍👧 ä")).toMatchObject({ used: 3 });
    expect(countCaption("Eine\nZeile")).toMatchObject({ used: 10 });
  });

  it("hält nur Unsichtbares für leer – wie der Server", () => {
    for (const invisible of ["\u3164", "\u3164\u3164 \u200b", "\u200d", "\u2060\u2800", "\u202e\u202c", "\ufe0f", "\u00ad\u00ad"]) {
      expect(countThought(invisible).empty).toBe(true);
      expect(countCaption(invisible).empty).toBe(true);
      expect(checkShare({ mode: "text", text: invisible, caption: "", recording: "idle" })).toMatchObject({ ok: false, wait: false, focus: "text" });
      expect(checkShare({ mode: "audio", text: "", caption: invisible, recording: "ready" })).toMatchObject({ ok: false, wait: false, focus: "caption" });
    }
    // Ein Emoji oder ein Fragezeichen ist ein Gedanke.
    expect(countThought("\u{1F914}")).toMatchObject({ used: 1, empty: false });
    expect(countThought("?")).toMatchObject({ used: 1, empty: false });
    expect(checkShare({ mode: "text", text: "\u{1F469}\u200d\u{1F469}\u200d\u{1F467}", caption: "", recording: "idle" })).toEqual({ ok: true });
    // Unsichtbares zählt nicht mit: der Zähler stimmt mit dem des Servers überein.
    expect(countThought("a\u200b\u202eb\u3164")).toMatchObject({ used: 2 });
    expect(countThought(`Z${"\u0335".repeat(3000)}`)).toMatchObject({ used: 1 });
  });

  it("zeigt den Zähler erst nahe der Grenze", () => {
    expect(countThought("a".repeat(limits.thinkleChars - 200)).show).toBe(false);
    expect(countThought("a".repeat(limits.thinkleChars - 20))).toMatchObject({ show: true, over: false, left: 20 });
    expect(countThought("a".repeat(limits.thinkleChars + 3))).toMatchObject({ show: true, over: true, left: -3 });
  });

  it("sagt Screenreadern nur die Schwellen an", () => {
    expect(counterAnnouncement({ left: 200, show: false, over: false })).toBe("");
    expect(counterAnnouncement({ left: 60, show: true, over: false })).toBe("");
    expect(counterAnnouncement({ left: 48, show: true, over: false })).toBe("Noch höchstens 50 Zeichen.");
    expect(counterAnnouncement({ left: 47, show: true, over: false })).toBe("Noch höchstens 50 Zeichen.");
    expect(counterAnnouncement({ left: 7, show: true, over: false })).toBe("Noch höchstens 10 Zeichen.");
    expect(counterAnnouncement({ left: 0, show: true, over: false })).toBe("Die Grenze ist erreicht.");
    expect(counterAnnouncement({ left: -4, show: true, over: true })).toMatch(/^Zu lang/);
  });

  it("prüft eine Text-Thinkle", () => {
    expect(checkShare({ mode: "text", text: "Ein Gedanke", caption: "", recording: "idle" })).toEqual({ ok: true });
    expect(checkShare({ mode: "text", text: " \n ", caption: "", recording: "idle" })).toMatchObject({ ok: false, wait: false, focus: "text" });
    const over = checkShare({ mode: "text", text: "a".repeat(limits.thinkleChars + 12), caption: "", recording: "idle" });
    expect(over).toMatchObject({ ok: false, wait: false, focus: "text" });
    expect(over.ok === false && over.wait === false ? over.message : "").toContain("12 Zeichen zu lang");
  });

  it("verlangt bei Audio und Video Aufnahme und Beschreibung", () => {
    expect(checkShare({ mode: "audio", text: "", caption: "Worum es geht", recording: "idle" })).toMatchObject({ ok: false, wait: false, focus: "recorder" });
    expect(checkShare({ mode: "audio", text: "", caption: "Worum es geht", recording: "recording" })).toMatchObject({ ok: false, wait: false, focus: "recorder" });
    expect(checkShare({ mode: "video", text: "", caption: "Worum es geht", recording: "failed" })).toMatchObject({ ok: false, wait: false, focus: "recorder" });
    expect(checkShare({ mode: "video", text: "Text zählt hier nicht", caption: " ", recording: "ready" })).toMatchObject({ ok: false, wait: false, focus: "caption" });
    expect(checkShare({ mode: "audio", text: "", caption: "a".repeat(limits.captionChars + 1), recording: "ready" })).toMatchObject({ ok: false, wait: false, focus: "caption" });
    expect(checkShare({ mode: "audio", text: "", caption: "Worum es geht", recording: "ready" })).toEqual({ ok: true });
  });

  it("wartet auf eine Aufnahme, die noch hochlädt – aber nur, wenn sonst nichts fehlt", () => {
    expect(checkShare({ mode: "audio", text: "", caption: "Worum es geht", recording: "uploading" })).toEqual({ ok: false, wait: true });
    expect(checkShare({ mode: "video", text: "", caption: "Worum es geht", recording: "processing" })).toEqual({ ok: false, wait: true });
    expect(checkShare({ mode: "video", text: "", caption: "", recording: "processing" })).toMatchObject({ ok: false, wait: false, focus: "caption" });
  });
});

describe("Die Blase um den Gedanken", () => {
  /** Jedes Zeichen 10 px breit, jede Zeile 27 px hoch. */
  const measure = (chars: number) => (width: number) => Math.max(1, Math.ceil((chars * 10) / width)) * 27;

  it("nimmt die kleinste Kugel, in die der Text passt", () => {
    const small = fitThought(measure(20), 336);
    expect(small).toMatchObject({ diameter: 190, round: true, capsuleHeight: null });
    expect(small.width).toBe(Math.round(190 * 0.72));

    const medium = fitThought(measure(120), 336);
    expect(medium.round).toBe(true);
    expect(medium.diameter).toBeGreaterThan(190);
    expect(medium.diameter).toBeLessThanOrEqual(336);
    // Die Ecken des Textes liegen innerhalb der Kugel.
    expect(Math.hypot(medium.width / 2, medium.height / 2)).toBeLessThanOrEqual(medium.diameter / 2 - 13);
  });

  it("wächst mit dem Text", () => {
    const sizes = [20, 80, 160, 240].map((chars) => fitThought(measure(chars), 336).diameter);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
  });

  it("wird jenseits der größten Kugel zur Kapsel", () => {
    const long = fitThought(measure(600), 336);
    expect(long.round).toBe(false);
    expect(long.diameter).toBe(336);
    expect(long.capsuleHeight).toBeGreaterThan(336);
    expect(long.capsuleHeight).toBeGreaterThanOrEqual(long.height);
  });

  it("wird nie kleiner als die kleinste Kugel", () => {
    expect(fitThought(measure(600), 120).diameter).toBe(190);
  });
});

describe("Angefangenes", () => {
  it("merkt sich Text je Zusammenhang und vergisst Leeres", () => {
    const store = createDraftStore();
    expect(store.read("neu")).toBeNull();
    store.write("neu", { text: "Ein Anfang", caption: "", topics: null });
    store.write("antwort:a1", { text: "", caption: "Zur Aufnahme", topics: null });
    expect(store.read("neu")?.text).toBe("Ein Anfang");
    expect(store.read("antwort:a1")?.caption).toBe("Zur Aufnahme");

    store.write("neu", { text: "  ", caption: "", topics: null });
    expect(store.read("neu")).toBeNull();
    store.clear("antwort:a1");
    expect(store.read("antwort:a1")).toBeNull();
  });

  it("teilt nichts zwischen zwei Besuchen", () => {
    const one = createDraftStore();
    const two = createDraftStore();
    one.write("neu", { text: "nur hier", caption: "", topics: null });
    expect(two.read("neu")).toBeNull();
  });
});
