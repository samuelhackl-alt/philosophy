import { describe, expect, it } from "vitest";

import { formatDuration, plural, relativeTime, spokenDuration } from "@/lib/format";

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
