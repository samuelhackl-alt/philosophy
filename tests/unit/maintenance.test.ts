import { existsSync, writeFileSync } from "node:fs";

import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { db, schema } from "@/db";
import { newId } from "@/lib/ids";
import { maintainSoon, runMaintenance, startMaintenance, whenMaintenanceIdle } from "@/server/maintenance";
import { mediaPath } from "@/server/media/files";
import { ensureMediaWorker } from "@/server/media/queue";
import { createThinkle } from "@/server/posts/mutations";
import { recordPulse } from "@/server/presence";

import { makeUser } from "../helpers/factories";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const helene = makeUser("helene");

function addSession(expiresAt: number): string {
  const id = newId();
  db.insert(schema.sessions).values({ id, tokenHash: newId(32), userId: helene.id, userAgent: "Safari", createdAt: expiresAt - HOUR, lastUsedAt: expiresAt - HOUR, expiresAt }).run();
  return id;
}

function addToken(expiresAt: number, usedAt: number | null = null): string {
  const id = newId();
  db.insert(schema.authTokens).values({ id, userId: helene.id, type: "reset_password", tokenHash: newId(32), createdAt: expiresAt - HOUR, expiresAt, usedAt }).run();
  return id;
}

/** Eine fertige Aufnahme samt Datei, wie sie nach dem Umwandeln daliegt. */
function addRecording(createdAt: number): { id: string; file: string } {
  const id = newId();
  const storageKey = `${id}.m4a`;
  writeFileSync(mediaPath(storageKey), "ton");
  db.insert(schema.media).values({ id, ownerId: helene.id, kind: "audio", mime: "audio/mp4", sizeBytes: 3, durationMs: 1000, storageKey, status: "ready", createdAt }).run();
  return { id, file: mediaPath(storageKey) };
}

const hasSession = (id: string) => db.select().from(schema.sessions).where(eq(schema.sessions.id, id)).get() !== undefined;
const hasToken = (id: string) => db.select().from(schema.authTokens).where(eq(schema.authTokens.id, id)).get() !== undefined;
const hasRecording = (id: string) => db.select().from(schema.media).where(eq(schema.media.id, id)).get() !== undefined;
const presenceKeys = () => db.select().from(schema.presence).all().map((row) => row.key);

function addAiUsage(createdAt: number, userId: string | null = helene.id): string {
  const id = newId();
  db.insert(schema.aiUsage).values({ id, userId, purpose: userId ? "agent_draft" : "moderation", createdAt }).run();
  return id;
}
const aiUsageIds = () => db.select().from(schema.aiUsage).all().map((row) => row.id);

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.doUnmock("@/server/auth/tokens");
  await whenMaintenanceIdle();
});

describe("Hausarbeit des Servers", () => {
  it("löscht in einem Lauf, was abgelaufen ist – und lässt alles andere liegen", async () => {
    const now = Date.now();
    const oldSession = addSession(now - 1000);
    const liveSession = addSession(now + HOUR);
    const oldToken = addToken(now - 1000);
    const usedOldToken = addToken(now - 1000, now - 2 * HOUR);
    const liveToken = addToken(now + HOUR);

    const abandoned = addRecording(now - 25 * HOUR);
    const fresh = addRecording(now - 23 * HOUR);
    const shared = addRecording(now - 25 * HOUR);
    expect(createThinkle({ authorId: helene.id, kind: "audio", body: "Bleibt, weil geteilt", mediaId: shared.id })).toMatchObject({ ok: true });

    db.insert(schema.presence).values({ key: "g:alt", lastSeen: now - 11 * MINUTE }).run();
    db.insert(schema.presence).values({ key: "g:da", lastSeen: now - MINUTE }).run();

    // Verbrauchsbuch der KI: Zeilen zählen 24 Stunden – danach verschwinden sie, auch wenn kein
    // weiterer KI-Aufruf kommt (bisher räumte nur der nächste Aufruf auf).
    const oldUsage = addAiUsage(now - 24 * HOUR);
    const oldModerationUsage = addAiUsage(now - 3 * 24 * HOUR, null);
    const countedUsage = addAiUsage(now - 24 * HOUR + MINUTE);

    expect(await runMaintenance(now)).toEqual({ failed: [] });

    expect(aiUsageIds()).toEqual([countedUsage]);
    expect(aiUsageIds()).not.toContain(oldUsage);
    expect(aiUsageIds()).not.toContain(oldModerationUsage);

    expect(hasSession(oldSession)).toBe(false);
    expect(hasSession(liveSession)).toBe(true);
    expect(hasToken(oldToken)).toBe(false);
    expect(hasToken(usedOldToken)).toBe(false);
    expect(hasToken(liveToken)).toBe(true);

    expect(hasRecording(abandoned.id)).toBe(false);
    expect(existsSync(abandoned.file)).toBe(false);
    expect(hasRecording(fresh.id)).toBe(true);
    expect(existsSync(fresh.file)).toBe(true);
    expect(hasRecording(shared.id)).toBe(true);
    expect(existsSync(shared.file)).toBe(true);

    expect(presenceKeys()).toEqual(["g:da"]);
  });

  it("macht weiter, wenn ein Teil scheitert, und schreibt dazu eine Zeile ins Protokoll", async () => {
    const now = Date.now();
    const oldSession = addSession(now - 1000);
    const oldToken = addToken(now - 1000);
    db.insert(schema.presence).values({ key: "g:uralt", lastSeen: now - HOUR }).run();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("@/server/auth/tokens", () => ({
      deleteExpiredAuthTokens: () => {
        throw new Error("Datenbank gesperrt");
      },
    }));

    expect(await runMaintenance(now)).toEqual({ failed: ["tokens"] });

    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toMatch(/^\[aufräumen\] Abgelaufene Links konnten nicht gelöscht werden: Datenbank gesperrt$/);
    expect(hasSession(oldSession)).toBe(false);
    expect(hasToken(oldToken)).toBe(true);
    expect(presenceKeys()).not.toContain("g:uralt");
  });

  it("läuft nebenbei höchstens einmal in der Stunde", async () => {
    // Weit genug in der Zukunft: unabhängig davon, wann die Läufe davor waren.
    const start = Date.now() + 5 * HOUR;
    maintainSoon(start);
    await whenMaintenanceIdle();

    const session = addSession(start - 1000);
    maintainSoon(start + 59 * MINUTE);
    await whenMaintenanceIdle();
    expect(hasSession(session)).toBe(true);

    maintainSoon(start + 61 * MINUTE);
    await whenMaintenanceIdle();
    expect(hasSession(session)).toBe(false);
  });

  it("hängt am Herzschlag und an den Anfragen nach Aufnahmen", async () => {
    // Der Herzschlag reicht seine Uhrzeit durch.
    const later = Date.now() + 10 * HOUR;
    const first = addSession(later - 1000);
    recordPulse({ userId: helene.id }, later);
    await whenMaintenanceIdle();
    expect(hasSession(first)).toBe(false);

    // Kurz darauf noch einmal: nichts geschieht.
    const second = addSession(later - 1000);
    recordPulse({ userId: helene.id }, later + MINUTE);
    await whenMaintenanceIdle();
    expect(hasSession(second)).toBe(true);

    // Eine Anfrage nach einer Aufnahme, über eine Stunde später (nur die Uhr wird vorgestellt).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(later + 2 * HOUR);
    ensureMediaWorker();
    await whenMaintenanceIdle();
    expect(hasSession(second)).toBe(false);
  });

  it("startet in den Unit-Tests keinen Zeitgeber", () => {
    expect(startMaintenance()).toBe(false);
    expect((globalThis as { __thinkleMaintenance?: { timers: unknown } }).__thinkleMaintenance?.timers).toBeNull();
  });
});
