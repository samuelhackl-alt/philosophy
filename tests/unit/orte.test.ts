import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  PEOPLE_MAX_PAGE,
  PEOPLE_PAGE_SIZE,
  parseFollowCursor,
  parsePeoplePage,
  parsePeopleSort,
  parseProfileTab,
  peopleHref,
  profileDescription,
  profileHref,
  websiteLink,
} from "@/components/profile/logic";
import { adjustedCount, first, parseCursor, parseTopicSort, splitByFollow, topicHref } from "@/components/topic/logic";
import { db, schema } from "@/db";
import { FOLLOW_PAGE_SIZE, type PeoplePage, getProfile, listFollowers, listFollowing } from "@/server/people";

import { makeUser } from "../helpers/factories";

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

describe("Folgende und Folgt: lange Listen", () => {
  /** Geht mit dem Cursor durch alle Seiten und sammelt die Benutzernamen. */
  function walk(load: (cursor: string | null) => PeoplePage): { names: string[]; pages: number } {
    const names: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = load(cursor);
      names.push(...page.people.map((person) => person.username));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 20);
    return { names, pages };
  }

  it("„Folgende“ geht mit dem Cursor durch alle – ohne Lücke, ohne Doppelte, die Neuesten zuerst", () => {
    const star = makeUser("vielgefolgt");
    const base = Date.now() - 1_000_000;
    // 125 Folgende, je zehn im selben Augenblick (so legen Beispielinhalte sie an): dann entscheidet die Kennung.
    const fans = Array.from({ length: 125 }, (_, index) => ({ ...makeUser(`fan${index}`), at: base + Math.floor(index / 10) }));
    for (const fan of fans) db.insert(schema.follows).values({ followerId: fan.id, followeeId: star.id, createdAt: fan.at }).run();

    const first = listFollowers(star.id, null);
    expect(first.people).toHaveLength(FOLLOW_PAGE_SIZE);
    expect(first.nextCursor).toMatch(/^\d+_[a-z0-9]+$/);
    // Der Cursor hat die Form, die `?vor=` annimmt – und nur die.
    expect(parseFollowCursor(first.nextCursor ?? undefined)).toBe(first.nextCursor);
    for (const other of [undefined, "", "12", "3_1700000000000_abcdefgh", "1700000000000_ABCDEFGH", "1700000000000_abc", "x_abcdefgh", "1700000000000_abcdefgh'--"]) {
      expect(parseFollowCursor(other)).toBeNull();
    }

    const all = walk((cursor) => listFollowers(star.id, null, { cursor }));
    expect(all.pages).toBe(3);
    expect(all.names).toHaveLength(125);
    expect(new Set(all.names).size).toBe(125);
    // Die Zahl im Profil und die Liste sagen dasselbe.
    expect(getProfile("vielgefolgt", null)!.followerCount).toBe(all.names.length);
    // Neueste zuerst: die letzten fünf (fan120–fan124) stehen vorn, die ersten zehn am Ende.
    expect(all.names.slice(0, 5).sort()).toEqual(["fan120", "fan121", "fan122", "fan123", "fan124"]);
    expect(all.names.slice(-10).sort()).toEqual(["fan0", "fan1", "fan2", "fan3", "fan4", "fan5", "fan6", "fan7", "fan8", "fan9"]);

    // Ein gesperrtes Konto fehlt auf jeder Seite – und die letzte Seite endet ohne Cursor.
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.username, "fan60")).run();
    const without = walk((cursor) => listFollowers(star.id, null, { cursor }));
    expect(without.names).toHaveLength(124);
    expect(without.names).not.toContain("fan60");
    expect(getProfile("vielgefolgt", null)!.followerCount).toBe(124);
  });

  it("„Folgt“ blättert genauso", () => {
    const reader = makeUser("vielleser");
    const base = Date.now() - 500_000;
    const heads = Array.from({ length: 60 }, (_, index) => ({ ...makeUser(`kopf${index}`), at: base + index }));
    for (const head of heads) db.insert(schema.follows).values({ followerId: reader.id, followeeId: head.id, createdAt: head.at }).run();

    const first = listFollowing(reader.id, null);
    expect(first.people).toHaveLength(FOLLOW_PAGE_SIZE);
    expect(first.people[0]!.username).toBe("kopf59");
    const second = listFollowing(reader.id, null, { cursor: first.nextCursor });
    expect(second.people.map((person) => person.username)).toEqual(["kopf9", "kopf8", "kopf7", "kopf6", "kopf5", "kopf4", "kopf3", "kopf2", "kopf1", "kopf0"]);
    expect(second.nextCursor).toBeNull();
    expect(getProfile("vielleser", null)!.followingCount).toBe(60);

    // Genau eine volle Seite: kein „Mehr laden“ ins Leere.
    expect(listFollowing(reader.id, null, { limit: 60 }).nextCursor).toBeNull();
    // Die schauende Person sieht, wem sie selbst folgt.
    const seen = listFollowing(reader.id, reader.id, { limit: 3 });
    expect(seen.people.every((person) => person.viewerFollows)).toBe(true);
  });

  it("ein unbrauchbarer Cursor beginnt von vorn, einer hinter dem Ende zeigt nichts", () => {
    const reader = db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, "vielleser")).get()!;
    expect(listFollowing(reader.id, null, { cursor: "'; DROP TABLE follows; --" }).people).toHaveLength(FOLLOW_PAGE_SIZE);
    expect(listFollowing(reader.id, null, { cursor: "1_aaaaaaaa" })).toEqual({ people: [], nextCursor: null, continued: true });
  });

  it("„weiter hinten in der Liste“ gilt nur, wenn vor dem Cursor wirklich jemand steht", () => {
    const reader = db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, "vielleser")).get()!;
    const first = listFollowing(reader.id, null);
    expect(first.continued).toBe(false);
    // Die zweite Seite: Davor stehen die ersten fünfzig.
    expect(listFollowing(reader.id, null, { cursor: first.nextCursor }).continued).toBe(true);
    // Ein Cursor vor dem Anfang (aus einem alten oder ausgedachten Link) zeigt die erste Seite – ohne den Hinweis.
    const before = listFollowing(reader.id, null, { cursor: "9999999999999999_zzzzzz" });
    expect(before.people.map((person) => person.username)).toEqual(first.people.map((person) => person.username));
    expect(before.continued).toBe(false);
    // Ein Cursor in fremder Form zählt als „von vorn“; wer niemandem folgt, ist nie „weiter hinten“.
    expect(listFollowing(reader.id, null, { cursor: "kaputt" }).continued).toBe(false);
    expect(listFollowers(reader.id, null, { cursor: "1_aaaaaaaa" })).toEqual({ people: [], nextCursor: null, continued: false });
    // Ein gesperrtes Konto zählt auch davor nicht mit: Steht nur es vor dem Cursor, beginnt die Seite am Anfang.
    const newest = first.people[0]!;
    const followedAt = db.select({ at: schema.follows.createdAt }).from(schema.follows).where(eq(schema.follows.followeeId, newest.id)).get()!.at;
    const behindNewest = `${followedAt}_${newest.id}`;
    expect(listFollowing(reader.id, null, { cursor: behindNewest }).continued).toBe(true);
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, newest.id)).run();
    expect(listFollowing(reader.id, null, { cursor: behindNewest }).continued).toBe(false);
    db.update(schema.users).set({ status: "active" }).where(eq(schema.users.id, newest.id)).run();
  });
});
