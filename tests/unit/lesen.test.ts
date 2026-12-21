import { describe, expect, it } from "vitest";

import { articleJsonLd, currentSectionIndex, essayDescription, jsonForScript, readingProgress, replyTargetLabel } from "@/components/essay/reading-rules";

/** Regeln der Leseansicht eines Essays, die ohne Browser und ohne Server auskommen. */

const author = { id: "u1", username: "helene", displayName: "Helene Brandt", tagline: "", avatarVersion: null, isDemo: false };

describe("readingProgress", () => {
  it("beginnt bei 0 und endet bei 1, sobald das Ende des Textes im Fenster steht", () => {
    expect(readingProgress(400, 3000, 800)).toBe(0);
    expect(readingProgress(0, 3000, 800)).toBe(0);
    expect(readingProgress(-1100, 3000, 800)).toBeCloseTo(0.5, 5);
    expect(readingProgress(-2200, 3000, 800)).toBe(1);
    expect(readingProgress(-5000, 3000, 800)).toBe(1);
  });

  it("kommt mit kurzen Texten und unbrauchbaren Maßen zurecht", () => {
    // Text kürzer als das Fenster: gelesen, sobald er oben anstößt
    expect(readingProgress(120, 300, 800)).toBe(0);
    expect(readingProgress(-1, 300, 800)).toBe(1);
    expect(readingProgress(0, 0, 800)).toBe(0);
    expect(readingProgress(Number.NaN, 3000, 800)).toBe(0);
  });
});

describe("currentSectionIndex", () => {
  it("nennt den letzten Abschnitt, dessen Überschrift die Leselinie erreicht hat", () => {
    expect(currentSectionIndex([300, 900, 1500], 120)).toBe(-1);
    expect(currentSectionIndex([120, 900, 1500], 120)).toBe(0);
    expect(currentSectionIndex([-600, 40, 700], 120)).toBe(1);
    expect(currentSectionIndex([-1800, -1200, -300], 120)).toBe(2);
  });

  it("überspringt Überschriften, die es im Dokument nicht gibt", () => {
    expect(currentSectionIndex([], 120)).toBe(-1);
    expect(currentSectionIndex([-50, Number.POSITIVE_INFINITY, 60], 120)).toBe(2);
  });
});

describe("essayDescription", () => {
  const essay = { slug: "titel", title: "Titel", subtitle: "", readingMinutes: 4 };

  it("nimmt den Untertitel und den Anfang des Textes", () => {
    const text = essayDescription({ body: "Wer eine Frage stellt, gibt etwas preis.", essay: { ...essay, subtitle: "Über Urteilskraft" }, author }, "Thinkle");
    expect(text).toBe("Über Urteilskraft – Wer eine Frage stellt, gibt etwas preis.");
  });

  it("kürzt lange Anfänge an einer Wortgrenze", () => {
    const text = essayDescription({ body: "Wort ".repeat(120), essay, author }, "Thinkle");
    expect(text.length).toBeLessThanOrEqual(184);
    expect(text.endsWith("…")).toBe(true);
  });

  it("hat auch ohne Text etwas zu sagen", () => {
    expect(essayDescription({ body: "", essay, author }, "Thinkle")).toBe("Essay von Helene Brandt auf Thinkle.");
  });
});

describe("articleJsonLd und jsonForScript", () => {
  const input = {
    url: "https://thinkle.example/essay/titel",
    title: "Ein </script><script>alert(1)</script> Titel & mehr",
    description: "Beschreibung",
    authorName: "Helene Brandt",
    authorUrl: "https://thinkle.example/koepfe/helene",
    publishedAt: Date.UTC(2026, 11, 12, 9, 0, 0),
    revisedAt: null,
    wordCount: 1234,
    topics: ["Technik & KI", "Erkenntnis"],
    siteName: "Thinkle",
    siteUrl: "https://thinkle.example",
  };

  it("beschreibt den Essay als Artikel mit Verfasserin und Daten", () => {
    const data = articleJsonLd(input);
    expect(data["@type"]).toBe("Article");
    expect(data.datePublished).toBe("2026-12-12T09:00:00.000Z");
    expect(data.dateModified).toBe("2026-12-12T09:00:00.000Z");
    expect(data.author).toEqual({ "@type": "Person", name: "Helene Brandt", url: "https://thinkle.example/koepfe/helene" });
    expect(data.articleSection).toBe("Technik & KI");
    expect(data.keywords).toBe("Technik & KI, Erkenntnis");
    expect(data.wordCount).toBe(1234);
  });

  it("nennt die Überarbeitung als Änderungsdatum und lässt Themen weg, wenn es keine gibt", () => {
    const data = articleJsonLd({ ...input, revisedAt: Date.UTC(2026, 11, 20, 9, 0, 0), topics: [] });
    expect(data.dateModified).toBe("2026-12-20T09:00:00.000Z");
    expect("articleSection" in data).toBe(false);
    expect("keywords" in data).toBe(false);
  });

  it("schreibt kein „<“ in den Block und bleibt dasselbe JSON", () => {
    const data = articleJsonLd(input);
    const text = jsonForScript(data);
    expect(text).not.toContain("<");
    expect(text).not.toContain(">");
    expect(text).not.toContain("&");
    expect(text).toContain("\\u003c/script\\u003e");
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(data)));
  });

  it("ersetzt auch die Zeilentrenner, die in Skripten nicht stehen dürfen", () => {
    const text = jsonForScript({ a: "x\u2028y\u2029z" });
    expect(text).toBe('{"a":"x\\u2028y\\u2029z"}');
    expect(JSON.parse(text)).toEqual({ a: "x\u2028y\u2029z" });
  });
});

describe("replyTargetLabel", () => {
  it("nennt einen Essay beim Titel und eine Thinkle bei ihrem Anfang", () => {
    expect(replyTargetLabel({ kind: "essay", body: "", essay: { slug: "a", title: "Die Maschine zweifelt nicht", subtitle: "", readingMinutes: 5 }, agentRole: null })).toBe("Die Maschine zweifelt nicht");
    expect(replyTargetLabel({ kind: "text", body: "Wissen ist kein Besitz.", essay: null, agentRole: null })).toBe("„Wissen ist kein Besitz.“");
  });

  it("findet Worte für Aufnahmen ohne Beschreibung und Essays ohne Titel", () => {
    expect(replyTargetLabel({ kind: "audio", body: "", essay: null, agentRole: null })).toBe("ein Audio");
    expect(replyTargetLabel({ kind: "video", body: "", essay: null, agentRole: null })).toBe("ein Video");
    expect(replyTargetLabel({ kind: "essay", body: "", essay: { slug: null, title: " ", subtitle: "", readingMinutes: 1 }, agentRole: null })).toBe("einen Essay");
  });
});
