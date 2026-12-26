import { describe, expect, it } from "vitest";

import { calendarDaysBetween, formatDuration, plural, relativeTime, spokenDuration } from "@/lib/format";
import { cleanLine, cleanName, cleanText, countChars, hasLetterOrDigit, hasVisibleText, splitLinks } from "@/lib/text";

/** Zeitpunkt in Berliner Winterzeit (UTC+1), z. B. at("2026-12-16", "01:00") */
function at(day: string, time: string): number {
  return Date.parse(`${day}T${time}:00+01:00`);
}

describe("relativeTime", () => {
  const now = at("2026-12-16", "10:00"); // ein Mittwoch

  it("nennt die letzten Minuten und Stunden", () => {
    expect(relativeTime(now - 20_000, now)).toBe("gerade eben");
    expect(relativeTime(now - 12 * 60_000, now)).toBe("vor 12\u00a0Min.");
    expect(relativeTime(at("2026-12-16", "07:00"), now)).toBe("vor 3\u00a0Std.");
  });

  it("sagt „gestern“ für den Kalendertag davor – auch wenn es nur eine Stunde her ist", () => {
    expect(relativeTime(at("2026-12-15", "08:00"), now)).toBe("gestern");
    expect(relativeTime(at("2026-12-15", "23:30"), at("2026-12-16", "00:30"))).toBe("gestern");
  });

  it("zählt danach Kalendertage und sagt nie „vor 1 Tagen“", () => {
    // Montagabend, gesehen in der Nacht auf Mittwoch: 30 Stunden her, aber zwei Kalendertage.
    expect(relativeTime(at("2026-12-14", "19:00"), at("2026-12-16", "01:00"))).toBe("vor 2\u00a0Tagen");
    expect(relativeTime(at("2026-12-14", "09:00"), now)).toBe("vor 2\u00a0Tagen");
    expect(relativeTime(at("2026-12-10", "23:00"), now)).toBe("vor 6\u00a0Tagen");
  });

  it("zeigt nach einer Woche das Datum, im Vorjahr mit Jahreszahl", () => {
    expect(relativeTime(at("2026-12-09", "09:00"), now)).toBe("9. Dez.");
    expect(relativeTime(at("2025-11-03", "09:00"), now)).toBe("3. November 2025");
  });

  it("liegt nie in der Zukunft", () => {
    expect(relativeTime(now + 60_000, now)).toBe("gerade eben");
  });

  it("bleibt am selben Tag bei Stunden – auch kurz vor Mitternacht", () => {
    expect(relativeTime(at("2026-12-16", "00:10"), at("2026-12-16", "23:45"))).toBe("vor 23\u00a0Std.");
    expect(relativeTime(at("2026-12-16", "00:00"), at("2026-12-16", "23:59"))).toBe("vor 23\u00a0Std.");
    expect(relativeTime(at("2026-12-16", "08:20"), at("2026-12-16", "10:00"))).toBe("vor 2\u00a0Std.");
  });

  it("zählt Kalendertage in Berlin, auch an den Tagen der Zeitumstellung", () => {
    // Herbst 2026: Sonntag, der 25. Oktober, hat 25 Stunden (um 3 Uhr zurück auf 2 Uhr).
    const saturdayEvening = Date.parse("2026-10-24T22:00:00+02:00");
    const sundayNight = Date.parse("2026-10-25T23:30:00+01:00");
    expect(calendarDaysBetween(saturdayEvening, sundayNight)).toBe(1);
    expect(relativeTime(saturdayEvening, sundayNight)).toBe("gestern");
    // Derselbe lange Sonntag: 00:10 Sommerzeit bis 23:50 Winterzeit sind fast 25 Stunden – und heute.
    expect(relativeTime(Date.parse("2026-10-25T00:10:00+02:00"), Date.parse("2026-10-25T23:50:00+01:00"))).toBe("vor 23\u00a0Std.");
    expect(relativeTime(Date.parse("2026-10-23T12:00:00+02:00"), sundayNight)).toBe("vor 2\u00a0Tagen");

    // Frühjahr 2026: Sonntag, der 29. März, hat 23 Stunden (um 2 Uhr vor auf 3 Uhr).
    const before = Date.parse("2026-03-28T23:30:00+01:00");
    const shortSunday = Date.parse("2026-03-29T23:50:00+02:00");
    expect(calendarDaysBetween(before, shortSunday)).toBe(1);
    expect(relativeTime(before, shortSunday)).toBe("gestern");
    expect(relativeTime(Date.parse("2026-03-29T00:30:00+01:00"), shortSunday)).toBe("vor 22\u00a0Std.");
    expect(relativeTime(shortSunday, Date.parse("2026-03-30T08:00:00+02:00"))).toBe("gestern");
    expect(relativeTime(before, Date.parse("2026-03-30T00:30:00+02:00"))).toBe("vor 2\u00a0Tagen");
  });
});

describe("Zahlen und Dauern", () => {
  it("setzt ein geschütztes Leerzeichen zwischen Zahl und Wort", () => {
    expect(plural(1, "Antwort", "Antworten")).toBe("1\u00a0Antwort");
    expect(plural(2418, "Antwort", "Antworten")).toBe("2.418\u00a0Antworten");
  });

  it("schreibt Dauern für Auge und Ohr", () => {
    expect(formatDuration(102_000)).toBe("1:42");
    expect(spokenDuration(102_000)).toBe("1 Minute 42 Sekunden");
    expect(spokenDuration(1_000)).toBe("1 Sekunde");
  });
});

describe("Links im Text", () => {
  const links = (text: string) => splitLinks(text).filter((part) => part.type === "link").map((part) => part.value);

  it("lässt Satzzeichen am Ende draußen", () => {
    expect(splitLinks("Lies https://example.org/a, dann weiter.")).toEqual([
      { type: "text", value: "Lies " },
      { type: "link", value: "https://example.org/a" },
      { type: "text", value: ", dann weiter." },
    ]);
    expect(links("Wirklich: https://example.org/a?b=c!?")).toEqual(["https://example.org/a?b=c"]);
  });

  it("behält eine schließende Klammer, die zur Adresse gehört", () => {
    expect(links("https://de.wikipedia.org/wiki/Zeit_(Philosophie)")).toEqual(["https://de.wikipedia.org/wiki/Zeit_(Philosophie)"]);
    expect(splitLinks("Siehe https://de.wikipedia.org/wiki/Zeit_(Philosophie).")).toEqual([
      { type: "text", value: "Siehe " },
      { type: "link", value: "https://de.wikipedia.org/wiki/Zeit_(Philosophie)" },
      { type: "text", value: "." },
    ]);
    expect(links("https://example.org/a_(b).")).toEqual(["https://example.org/a_(b)"]);
    expect(links("https://example.org/liste[1]")).toEqual(["https://example.org/liste[1]"]);
  });

  it("lässt eine Klammer draußen, die den Satz schließt", () => {
    expect(splitLinks("(siehe https://example.org/a)")).toEqual([
      { type: "text", value: "(siehe " },
      { type: "link", value: "https://example.org/a" },
      { type: "text", value: ")" },
    ]);
    expect(links("(vgl. https://de.wikipedia.org/wiki/Zeit_(Philosophie)).")).toEqual(["https://de.wikipedia.org/wiki/Zeit_(Philosophie)"]);
    expect(links("[https://example.org/a]")).toEqual(["https://example.org/a"]);
  });
});

describe("Texte aufräumen", () => {
  it("vereinheitlicht Umbrüche und Leerraum wie bisher", () => {
    expect(cleanText("  Zeile eins.  \r\n\r\n\r\n\r\nZeile zwei.\t\n")).toBe("Zeile eins.\n\nZeile zwei.");
    expect(cleanText("a \t \nb\rc")).toBe("a\nb\nc");
    expect(cleanText("Tab\tbleibt, Steuer\u0001zeichen\u007f nicht")).toBe("Tab\tbleibt, Steuerzeichen nicht");
    expect(cleanLine(" Eine\n Zeile \n")).toBe("Eine Zeile");
  });

  it("bleibt auch bei sehr langen Eingaben schnell (kein Ausdruck, der zurücksetzt)", () => {
    const inputs = [
      `${" ".repeat(200_000)}x`,
      `x${" \t".repeat(100_000)}x\n${" ".repeat(200_000)}`,
      `a${"\u200d".repeat(200_000)}b`,
      `Z${"\u0301".repeat(200_000)}`,
      "\n".repeat(200_000),
    ];
    const started = performance.now();
    expect(cleanText(inputs[0]!)).toBe("x");
    expect(cleanText(inputs[1]!)).toBe(`x${" \t".repeat(100_000)}x`);
    expect(cleanText(inputs[2]!)).toBe("ab");
    expect(countChars(cleanText(inputs[3]!))).toBe(1);
    expect(cleanText(inputs[4]!)).toBe("");
    for (const input of inputs) {
      cleanLine(input);
      cleanName(input);
    }
    // Der alte Ausdruck brauchte für 200 000 Leerzeichen über zehn Sekunden.
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("entfernt Richtungszeichen, Füllzeichen und was XML verbietet", () => {
    expect(cleanText("\u202enitsuA adA\u202c")).toBe("nitsuA adA");
    expect(cleanText("links\u200e \u200frechts \u2066x\u2069 \u061c")).toBe("links rechts x");
    expect(cleanText("Mod\u200beration So\u00adnne Wort\u2060laut")).toBe("Moderation Sonne Wortlaut");
    for (const filler of ["\u3164", "\u115f", "\u1160", "\u2800", "\uffa0", "\u180e", "\ufeff", "\u2028", "\u2029"]) {
      expect(cleanText(`${filler}${filler}`)).toBe("");
      expect(cleanName(`A${filler}B`)).toBe("AB");
    }
    expect(cleanText("T\ufffee\uffffl \ud800 Ende\udc00")).toBe("Tel  Ende");
    // Ein vollständiges Paar ist ein Zeichen und bleibt.
    expect(cleanText("Gut \u{1F642}")).toBe("Gut \u{1F642}");
  });

  it("lässt Schrift von rechts nach links und Zeichen anderer Schriften stehen", () => {
    expect(cleanText("שלום עולם")).toBe("שלום עולם");
    expect(cleanName("  مريم   الخطيب ")).toBe("مريم الخطيب");
    expect(cleanText("Tiếng Việt, ελληνικά, 日本語")).toBe("Tiếng Việt, ελληνικά, 日本語");
  });

  it("behält breitenlose Verbinder nur dort, wo sie etwas verbinden", () => {
    const family = "\u{1F469}\u200d\u{1F469}\u200d\u{1F467}";
    expect(cleanText(`${family} ä`)).toBe(`${family} ä`);
    expect(countChars(cleanText(`${family} ä`))).toBe(3);
    // Persisch schreibt „می‌خواهم“ mit einem breitenlosen Nichtverbinder.
    expect(cleanText("می\u200cخواهم")).toBe("می\u200cخواهم");
    expect(cleanText("\u200dRand\u200c")).toBe("Rand");
    expect(cleanText("a\u200d\u200d\u200cb")).toBe("ab");
    expect(cleanText("Wort \u200d Wort\u200d\nZeile")).toBe("Wort  Wort\nZeile");
    expect(cleanText("\u200d\u200c\u200d")).toBe("");
    // In Namen haben sie nichts verloren.
    expect(cleanName("Ada\u200d Lovelace\u200c")).toBe("Ada Lovelace");
  });

  it("begrenzt aufgesetzte Zeichen je Buchstabe", () => {
    const zalgo = `Z${"\u0335".repeat(3000)}a`;
    const clean = cleanText(zalgo);
    expect(Array.from(clean).length).toBe(1 + 6 + 1);
    expect(countChars(clean)).toBe(2);
    // Übliche Verbindungen bleiben unberührt (vietnamesisch: zwei Akzente; zerlegt eingegeben).
    expect(cleanText("Vie\u0302\u0323t")).toBe("Việt");
  });

  it("erkennt, ob etwas zu sehen ist", () => {
    expect(hasVisibleText("?")).toBe(true);
    expect(hasVisibleText("\u{1F642}")).toBe(true);
    expect(hasVisibleText("…")).toBe(true);
    expect(hasVisibleText("")).toBe(false);
    expect(hasVisibleText(" \u00a0\u3000\n")).toBe(false);
    expect(hasVisibleText("\ufe0f\u0301")).toBe(false);
    expect(hasVisibleText("\u{e0041}\u{e007f}")).toBe(false);
    for (const invisible of ["\u3164\u3164", "\u200b", "\u2060\u2800", "\u202e\u202c", "\u200d", "\u00ad"]) {
      expect(hasVisibleText(cleanText(invisible))).toBe(false);
    }
    expect(hasLetterOrDigit("?!")).toBe(false);
    expect(hasLetterOrDigit("\u{1F642}")).toBe(false);
    expect(hasLetterOrDigit("7")).toBe(true);
    expect(hasLetterOrDigit("李")).toBe(true);
  });
});
