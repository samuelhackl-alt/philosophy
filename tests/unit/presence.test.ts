import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db, schema } from "@/db";
import { whenMaintenanceIdle } from "@/server/maintenance";
import { notify } from "@/server/notifications";
import { clearPresence, countHere, countOnline, isGuestId, ONLINE_WINDOW_MS, presenceKey, prunePresence, recordPulse } from "@/server/presence";

import { makeUser } from "../helpers/factories";

const GUEST_A = "a1b2c3d4e5f6g7h8i9j0";
const GUEST_B = "zzzzyyyyxxxxwwww1234";
const POST = "abcdefgh234567";
const T0 = 1_800_000_000_000;

const helene = makeUser("helene");
const tariq = makeUser("tariq");

beforeEach(() => {
  db.delete(schema.presence).run();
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
    recordPulse({ guest: GUEST_A, postId: POST }, T0);
    const row = db.select().from(schema.presence).get()!;
    expect(Object.keys(row).sort()).toEqual(["key", "lastSeen", "postId", "userId"]);
    expect(row.userId).toBeNull();
  });
});
