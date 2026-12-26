import { describe, expect, it } from "vitest";

import {
  PEOPLE_MAX_PAGE,
  PEOPLE_PAGE_SIZE,
  parsePeoplePage,
  parsePeopleSort,
  parseProfileTab,
  peopleHref,
  profileDescription,
  profileHref,
  websiteLink,
} from "@/components/profile/logic";
import { adjustedCount, first, parseCursor, parseTopicSort, splitByFollow, topicHref } from "@/components/topic/logic";

describe("Themen: Adressen und Reihenfolge", () => {
  it("liest den ersten Wert eines Suchparameters", () => {
    expect(first(undefined)).toBeUndefined();
    expect(first("a")).toBe("a");
    expect(first(["b", "c"])).toBe("b");
  });

  it("kennt nur „Neu“ und „Resonanz“", () => {
    expect(parseTopicSort("resonanz")).toBe("resonanz");
    expect(parseTopicSort("neu")).toBe("neu");
    expect(parseTopicSort("beliebt")).toBe("neu");
    expect(parseTopicSort(undefined)).toBe("neu");
  });

  it("lässt den Standard aus der Adresse", () => {
    expect(topicHref("zeit")).toBe("/themen/zeit");
    expect(topicHref("zeit", "resonanz")).toBe("/themen/zeit?sort=resonanz");
  });

  it("nimmt nur Cursor in den beiden bekannten Formen an", () => {
    expect(parseCursor("1766000000000_abc123def")).toBe("1766000000000_abc123def");
    expect(parseCursor("40")).toBe("40");
    expect(parseCursor("")).toBeNull();
    expect(parseCursor(undefined)).toBeNull();
    expect(parseCursor("1 OR 1=1")).toBeNull();
    expect(parseCursor("<script>")).toBeNull();
  });

  it("stellt gefolgte Themen nach vorn und hält die Reihenfolge", () => {
    const topics = [
      { id: "a", viewerFollows: false },
      { id: "b", viewerFollows: true },
      { id: "c", viewerFollows: false },
      { id: "d", viewerFollows: true },
    ];
    const { followed, others } = splitByFollow(topics);
    expect(followed.map((topic) => topic.id)).toEqual(["b", "d"]);
    expect(others.map((topic) => topic.id)).toEqual(["a", "c"]);
  });

  it("rechnet die Zahl der Folgenden nach dem Umschalten", () => {
    expect(adjustedCount(5, false, false)).toBe(5);
    expect(adjustedCount(5, false, true)).toBe(6);
    expect(adjustedCount(5, true, false)).toBe(4);
    expect(adjustedCount(5, true, true)).toBe(5);
    expect(adjustedCount(0, true, false)).toBe(0);
  });
});

describe("Köpfe: Adressen", () => {
  it("liest Reihenfolge und Seite defensiv", () => {
    expect(parsePeopleSort("neu")).toBe("neu");
    expect(parsePeopleSort("folgende")).toBe("folgende");
    expect(parsePeopleSort("x")).toBe("aktiv");
    expect(parsePeoplePage("3")).toBe(3);
    expect(parsePeoplePage("0")).toBe(1);
    expect(parsePeoplePage("-2")).toBe(1);
    expect(parsePeoplePage("2.5")).toBe(1);
    expect(parsePeoplePage("9999")).toBe(PEOPLE_MAX_PAGE);
    expect(parsePeoplePage(undefined)).toBe(1);
    // Jede Seite zeigt alle davor mit: mehr als 200 Köpfe liest keine einzelne Anfrage.
    expect(parsePeoplePage("50")).toBe(10);
    expect(PEOPLE_MAX_PAGE * PEOPLE_PAGE_SIZE).toBeLessThanOrEqual(200);
  });

  it("baut Adressen ohne Standardwerte", () => {
    expect(peopleHref()).toBe("/koepfe");
    expect(peopleHref("neu")).toBe("/koepfe?sort=neu");
    expect(peopleHref("aktiv", 2)).toBe("/koepfe?seite=2");
    expect(peopleHref("folgende", 3)).toBe("/koepfe?sort=folgende&seite=3");
  });

  it("kennt die drei Reiter eines Profils", () => {
    expect(parseProfileTab("essays")).toBe("essays");
    expect(parseProfileTab("antworten")).toBe("antworten");
    expect(parseProfileTab("alles")).toBe("thinkles");
    expect(profileHref("helene")).toBe("/koepfe/helene");
    expect(profileHref("helene", "essays")).toBe("/koepfe/helene?tab=essays");
  });
});

describe("Profil: Website und Beschreibung", () => {
  it("zeigt die Website ohne Schema, www und Schrägstrich am Ende", () => {
    expect(websiteLink("https://www.beispiel.de/")).toEqual({ href: "https://www.beispiel.de/", label: "beispiel.de" });
    expect(websiteLink("http://beispiel.de/texte/")).toEqual({ href: "http://beispiel.de/texte/", label: "beispiel.de/texte" });
    expect(websiteLink("beispiel.de/ich")).toEqual({ href: "https://beispiel.de/ich", label: "beispiel.de/ich" });
  });

  it("macht aus allem anderen keinen Link", () => {
    expect(websiteLink("")).toBeNull();
    expect(websiteLink("   ")).toBeNull();
    expect(websiteLink("javascript:alert(1)")).toBeNull();
    expect(websiteLink("data:text/html,x")).toBeNull();
    expect(websiteLink("mailto:a@beispiel.de")).toBeNull();
    expect(websiteLink("https://nutzer:geheim@beispiel.de")).toBeNull();
    expect(websiteLink("https://localhost")).toBeNull();
    expect(websiteLink("kein link")).toBeNull();
  });

  it("kürzt sehr lange Adressen in der Anzeige, nicht im Ziel", () => {
    const long = `https://beispiel.de/${"a".repeat(80)}`;
    const link = websiteLink(long);
    expect(link?.href).toBe(long);
    expect(Array.from(link?.label ?? "").length).toBe(48);
    expect(link?.label.endsWith("…")).toBe(true);
  });

  it("beschreibt ein Profil mit Kurzzeile, Biografie oder allgemein", () => {
    const base = { displayName: "Helene Brandt", username: "helene", tagline: "", bio: "" };
    expect(profileDescription(base, "Thinkle")).toBe("Helene Brandt (@helene) auf Thinkle: Thinkles, Essays und Antworten.");
    expect(profileDescription({ ...base, tagline: "Erkenntnistheorie" }, "Thinkle")).toBe("Helene Brandt (@helene) auf Thinkle: Erkenntnistheorie");
    expect(profileDescription({ ...base, bio: "Zeile eins\nZeile zwei" }, "Thinkle")).toContain("Zeile eins Zeile zwei");
    const long = profileDescription({ ...base, bio: "wort ".repeat(100) }, "Thinkle");
    expect(Array.from(long).length).toBeLessThanOrEqual(180);
    expect(long.endsWith("…")).toBe(true);
  });
});
