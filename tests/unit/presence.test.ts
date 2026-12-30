import { readFileSync } from "node:fs";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db, schema } from "@/db";
import { maintainSoon, runMaintenance, whenMaintenanceIdle } from "@/server/maintenance";
import { notify } from "@/server/notifications";
import { clearPresence, countHere, countOnline, isGuestId, leavePresence, ONLINE_WINDOW_MS, presenceKey, prunePresence, PULSE_RATE, recordPulse } from "@/server/presence";
import { resetAllRateLimits } from "@/server/rate-limit";

import { makeUser } from "../helpers/factories";

const GUEST_A = "a1b2c3d4e5f6g7h8i9j0";
const GUEST_B = "zzzzyyyyxxxxwwww1234";
const POST = "abcdefgh234567";
const T0 = 1_800_000_000_000;

const helene = makeUser("helene");
const tariq = makeUser("tariq");

/** Ein Gastwert in der vereinbarten Form, für jede Nummer ein anderer. */
function guestValue(n: number): string {
  return `gast${String(n).padStart(4, "0")}abcdefghijkl`;
}

beforeEach(() => {
  db.delete(schema.presence).run();
  resetAllRateLimits();
});

// Ein Herzschlag kann die stündliche Hausarbeit anstoßen; sie soll nicht in den nächsten Test ragen.
afterEach(async () => {
  await whenMaintenanceIdle();
});

describe("Anwesenheit", () => {
  it("bildet Schlüssel ohne den Gastwert selbst zu speichern", () => {
    expect(presenceKey({ userId: helene.id })).toBe(`u:${helene.id}`);
    const key = presenceKey({ guest: GUEST_A })!;
    expect(key).toMatch(/^g:[0-9a-f]{32}$/);
    expect(key).not.toContain(GUEST_A);
    expect(presenceKey({ guest: GUEST_A })).toBe(key);
    expect(presenceKey({ guest: GUEST_B })).not.toBe(key);
    // Das Konto geht vor: ein Mitglied zählt nie zusätzlich als Gast.
    expect(presenceKey({ userId: helene.id, guest: GUEST_A })).toBe(`u:${helene.id}`);
    expect(presenceKey({})).toBeNull();
  });

  it("lässt nur Gastwerte in der vereinbarten Form zu", () => {
    expect(isGuestId(GUEST_A)).toBe(true);
    for (const bad of ["kurz", "A1B2C3D4E5F6G7H8", "a".repeat(41), "a1b2c3d4e5f6g7h!", "", null, 12, "a1b2 c3d4e5f6g7h8"]) {
      expect(isGuestId(bad), String(bad)).toBe(false);
      expect(presenceKey({ guest: bad as string })).toBeNull();
    }
  });

  it("zählt Mitglieder und Gäste je einmal, egal wie oft sie sich melden", () => {
    expect(recordPulse({ userId: helene.id }, T0)).toEqual({ online: 1, here: null, unread: 0 });
    expect(recordPulse({ userId: helene.id }, T0 + 1000).online).toBe(1);
    expect(recordPulse({ guest: GUEST_A }, T0 + 2000)).toEqual({ online: 2, here: null, unread: null });
    expect(recordPulse({ guest: GUEST_A }, T0 + 3000).online).toBe(2);
    expect(recordPulse({ guest: GUEST_B }, T0 + 4000).online).toBe(3);
    expect(db.select().from(schema.presence).all()).toHaveLength(3);
  });

  it("speichert nichts ohne Konto und ohne gültigen Gastwert, antwortet aber", () => {
    recordPulse({ userId: helene.id }, T0);
    expect(recordPulse({}, T0)).toEqual({ online: 1, here: null, unread: null });
    expect(recordPulse({ guest: "zu-kurz" }, T0)).toEqual({ online: 1, here: null, unread: null });
    expect(db.select().from(schema.presence).all()).toHaveLength(1);
  });

  it("zählt, wer denselben Beitrag offen hat – nur mit postId", () => {
    expect(recordPulse({ userId: helene.id, postId: POST }, T0)).toMatchObject({ online: 1, here: 1 });
    expect(recordPulse({ guest: GUEST_A, postId: POST }, T0)).toMatchObject({ online: 2, here: 2 });
    expect(recordPulse({ userId: tariq.id }, T0)).toMatchObject({ online: 3, here: null });
    expect(countHere(POST, T0)).toBe(2);
    // Wer weiterzieht, ist nicht mehr „hier“.
    expect(recordPulse({ guest: GUEST_A }, T0 + 1000)).toMatchObject({ online: 3, here: null });
    expect(countHere(POST, T0 + 1000)).toBe(1);
    // Eine postId in falscher Form wird ignoriert.
    expect(recordPulse({ userId: tariq.id, postId: "../../etc" }, T0 + 1000).here).toBeNull();
    expect(db.select().from(schema.presence).where(eq(schema.presence.key, `u:${tariq.id}`)).get()!.postId).toBeNull();
  });

  it("vergisst, wer sich länger als 75 Sekunden nicht gemeldet hat", () => {
    recordPulse({ userId: helene.id, postId: POST }, T0);
    recordPulse({ guest: GUEST_A, postId: POST }, T0 + 30_000);
    expect(countOnline(T0 + ONLINE_WINDOW_MS - 1)).toBe(2);
    expect(countOnline(T0 + ONLINE_WINDOW_MS)).toBe(1);
    expect(countHere(POST, T0 + ONLINE_WINDOW_MS)).toBe(1);
    expect(countOnline(T0 + 30_000 + ONLINE_WINDOW_MS)).toBe(0);
    // Wer sich wieder meldet, ist wieder da.
    expect(recordPulse({ userId: helene.id }, T0 + 200_000).online).toBe(1);
  });

  it("räumt alte Zeilen nebenbei weg", () => {
    recordPulse({ guest: GUEST_A }, T0);
    recordPulse({ guest: GUEST_B }, T0 + 9 * 60_000);
    prunePresence(T0 + 11 * 60_000, true);
    const rows = db.select().from(schema.presence).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.key).toBe(presenceKey({ guest: GUEST_B }));

    // Auch ohne ausdrücklichen Aufruf: ein späterer Herzschlag räumt auf.
    recordPulse({ userId: helene.id }, T0 + 60 * 60_000);
    expect(db.select().from(schema.presence).all().map((row) => row.key)).toEqual([`u:${helene.id}`]);
  });

  it("ist niemand da, bleibt ein alter Eintrag bis zum stündlichen Aufräumen – so sagt es auch /datenschutz", async () => {
    const MINUTE = 60_000;
    await runMaintenance(T0);
    // Das letzte Mitglied schließt die Seite; danach meldet sich kein Browser mehr.
    db.insert(schema.presence).values({ key: "u:letztes-mitglied", lastSeen: T0 + MINUTE }).run();
    const stillThere = () => db.select().from(schema.presence).all().some((row) => row.key === "u:letztes-mitglied");
    // 59 Minuten nach dem Lauf ist der Eintrag 58 Minuten alt: Ohne Herzschlag räumt niemand, auch das Netz darunter noch nicht.
    maintainSoon(T0 + 59 * MINUTE);
    await whenMaintenanceIdle();
    expect(stillThere()).toBe(true);
    await runMaintenance(T0 + 60 * MINUTE);
    expect(stillThere()).toBe(false);

    // Mit Besuch dagegen verschwindet er beim Herzschlag eines anderen – geräumt wird höchstens einmal je Minute.
    db.insert(schema.presence).values({ key: "u:letztes-mitglied", lastSeen: T0 + 60 * MINUTE }).run();
    recordPulse({ guest: GUEST_A }, T0 + 70 * MINUTE + 1);
    recordPulse({ guest: GUEST_A }, T0 + 71 * MINUTE + 2);
    expect(stillThere()).toBe(false);

    const privacy = readFileSync(path.join(process.cwd(), "src", "app", "datenschutz", "page.tsx"), "utf8").replace(/\s+/g, " ");
    expect(privacy).toContain("wenn sie älter als zehn Minuten sind: binnen etwa einer Minute, solange jemand die Plattform geöffnet hat, sonst spätestens beim nächsten stündlichen Aufräumen des Servers.");
    expect(privacy).not.toContain("sobald sie älter als zehn Minuten sind.");
  });

  it("meldet Mitgliedern die Zahl ungelesener Mitteilungen", () => {
    notify({ userId: helene.id, type: "follow", actorId: tariq.id });
    expect(recordPulse({ userId: helene.id }, T0).unread).toBe(1);
    expect(recordPulse({ userId: tariq.id }, T0).unread).toBe(0);
    expect(recordPulse({ guest: GUEST_A }, T0).unread).toBeNull();
  });

  it("beendet die Anwesenheit eines Kontos sofort", () => {
    recordPulse({ userId: helene.id }, T0);
    recordPulse({ userId: tariq.id }, T0);
    clearPresence(helene.id);
    expect(countOnline(T0)).toBe(1);
  });

  it("speichert weder Adresse noch Gerät", () => {
    recordPulse({ guest: GUEST_A, postId: POST, client: "203.0.113.7" }, T0);
    const row = db.select().from(schema.presence).get()!;
    expect(Object.keys(row).sort()).toEqual(["key", "lastSeen", "postId", "userId"]);
    expect(row.userId).toBeNull();
    expect(JSON.stringify(row)).not.toContain("203.0.113.7");
  });
});

describe("Abschied: wer die Seite schließt oder neu lädt, zählt sofort nicht mehr", () => {
  it("nimmt den Gast aus „online“ und aus „hier“", () => {
    recordPulse({ userId: helene.id, postId: POST }, T0);
    expect(recordPulse({ guest: GUEST_A, postId: POST }, T0)).toMatchObject({ online: 2, here: 2 });
    expect(leavePresence({ guest: GUEST_A })).toBe(true);
    expect(countOnline(T0)).toBe(1);
    expect(countHere(POST, T0)).toBe(1);
    expect(db.select().from(schema.presence).all().map((row) => row.key)).toEqual([`u:${helene.id}`]);
  });

  it("zählt ein Neuladen nicht doppelt: alter Wert geht, neuer kommt", () => {
    for (let reload = 0; reload < 5; reload += 1) {
      expect(recordPulse({ guest: guestValue(reload) }, T0 + reload * 1000).online).toBe(1);
      leavePresence({ guest: guestValue(reload) });
    }
    expect(recordPulse({ guest: guestValue(5) }, T0 + 5000).online).toBe(1);
  });

  it("entfernt nur die Zeile zum eigenen Gastwert", () => {
    recordPulse({ userId: helene.id }, T0);
    recordPulse({ guest: GUEST_A }, T0);
    // Ein fremder, ein unbekannter oder ein ungültiger Wert trifft niemanden …
    expect(leavePresence({ guest: GUEST_B })).toBe(false);
    expect(leavePresence({ guest: "zu-kurz" })).toBe(false);
    expect(leavePresence({})).toBe(false);
    // … und über den Gastwert ist kein Konto zu erreichen, auch nicht mit dessen Kennung oder Schlüssel.
    expect(leavePresence({ guest: helene.id })).toBe(false);
    expect(leavePresence({ guest: `u:${helene.id}` })).toBe(false);
    expect(leavePresence({ guest: presenceKey({ guest: GUEST_A })!.slice(2) })).toBe(false);
    expect(countOnline(T0)).toBe(2);
  });
});

describe("neue Gastwerte je Anschluss", () => {
  const CLIENT = "203.0.113.7";
  const LIMIT = PULSE_RATE.newGuestsPerClient.limit;

  it("zählt höchstens fünf neue Gastwerte pro Minute von einem Anschluss, antwortet aber weiter", () => {
    expect(LIMIT).toBe(5);
    for (let n = 0; n < 40; n += 1) {
      const answer = recordPulse({ guest: guestValue(n), postId: POST, client: CLIENT }, T0 + n);
      expect(answer).toEqual({ online: Math.min(n + 1, LIMIT), here: Math.min(n + 1, LIMIT), unread: null });
    }
    expect(db.select().from(schema.presence).all()).toHaveLength(LIMIT);
    // Wer schon zählt, zählt weiter – auch wenn die Grenze erreicht ist.
    expect(recordPulse({ guest: guestValue(0), client: CLIENT }, T0 + 30_000).online).toBe(LIMIT);
    expect(db.select().from(schema.presence).where(eq(schema.presence.key, presenceKey({ guest: guestValue(0) })!)).get()!.lastSeen).toBe(T0 + 30_000);
  });

  it("lässt andere Anschlüsse und Mitglieder unberührt", () => {
    for (let n = 0; n < 10; n += 1) recordPulse({ guest: guestValue(n), client: CLIENT }, T0);
    expect(recordPulse({ guest: GUEST_A, client: "198.51.100.20" }, T0).online).toBe(LIMIT + 1);
    expect(recordPulse({ userId: helene.id, client: CLIENT }, T0).online).toBe(LIMIT + 2);
    expect(recordPulse({ userId: tariq.id, client: CLIENT }, T0).online).toBe(LIMIT + 3);
  });

  it("zählt einen zunächst nicht gezählten Gast, sobald die Minute um ist", () => {
    for (let n = 0; n < LIMIT; n += 1) recordPulse({ guest: guestValue(n), client: CLIENT }, T0);
    expect(recordPulse({ guest: GUEST_A, client: CLIENT }, T0 + 1000).online).toBe(LIMIT);
    // Der nächste Herzschlag desselben Gastes, eine halbe Minute später: noch dieselbe Minute.
    expect(recordPulse({ guest: GUEST_A, client: CLIENT }, T0 + 31_000).online).toBe(LIMIT);
    expect(recordPulse({ guest: GUEST_A, client: CLIENT }, T0 + 61_000).online).toBe(LIMIT + 1);
  });

  it("rechnet Neuladen nicht an: der Abschied gibt den Platz zurück", () => {
    for (let reload = 0; reload < 12; reload += 1) {
      expect(recordPulse({ guest: guestValue(reload), client: CLIENT }, T0 + reload * 100).online).toBe(1);
      expect(leavePresence({ guest: guestValue(reload), client: CLIENT })).toBe(true);
    }
    expect(recordPulse({ guest: guestValue(99), client: CLIENT }, T0 + 2000).online).toBe(1);
  });

  it("gibt keinen Platz zurück, wenn der Abschied niemanden trifft", () => {
    for (let n = 0; n < LIMIT; n += 1) recordPulse({ guest: guestValue(n), client: CLIENT }, T0);
    for (let n = 0; n < 20; n += 1) leavePresence({ guest: guestValue(500 + n), client: CLIENT });
    expect(recordPulse({ guest: GUEST_A, client: CLIENT }, T0 + 1000).online).toBe(LIMIT);
    // Erfundene Besucher lassen sich so auch nicht schneller anhäufen: weg und neu bleibt gleich viel.
    for (let n = 0; n < 20; n += 1) {
      leavePresence({ guest: guestValue(n % LIMIT), client: CLIENT });
      recordPulse({ guest: guestValue(600 + n), client: CLIENT }, T0 + 2000 + n);
      recordPulse({ guest: guestValue(n % LIMIT), client: CLIENT }, T0 + 2000 + n);
    }
    expect(countOnline(T0 + 3000)).toBeLessThanOrEqual(LIMIT);
  });
});
