import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", async () => (await import("../helpers/next-request")).nextHeaders);
// Ob ffmpeg installiert ist, soll diese Tests nicht entscheiden: Sie prüfen, was die Route vor dem Umwandeln tut.
vi.mock("@/server/media/ffmpeg", async (original) => ({ ...(await original<typeof import("@/server/media/ffmpeg")>()), ffmpegAvailable: async () => true }));

import { DELETE as discardMedia, GET as mediaStatus } from "@/app/api/media/[id]/route";
import { POST as uploadMedia } from "@/app/api/media/route";
import { POST as pulse } from "@/app/api/pulse/route";
import { GET as playRecording, HEAD as headRecording } from "@/app/media/[id]/route";
import { GET as playPoster, HEAD as headPoster } from "@/app/media/[id]/poster/route";
import { db, schema } from "@/db";
import { mediaDir } from "@/server/media/files";
import { hidePostAsAdmin, suspendAccount } from "@/server/moderation";
import { createThinkle } from "@/server/posts/mutations";
import { PULSE_RATE, presenceKey } from "@/server/presence";
import { RATE, resetAllRateLimits } from "@/server/rate-limit";
import { verifyOrigin } from "@/server/request";

import { databaseSnapshot } from "../helpers/database";
import { withEnv } from "../helpers/env";
import { makeMedia, makeUser } from "../helpers/factories";
import { browserRequest, makeSession } from "../helpers/next-request";

/**
 * Die schreibenden Route Handler, mit echten Anfragen aufgerufen. Server Actions prüft Next.js selbst
 * auf ihre Herkunft – Route Handler nicht: `verifyOrigin` ist dort die einzige Sperre gegen Anfragen,
 * die eine fremde Seite im Browser eines angemeldeten Mitglieds auslöst.
 */

const SITE = "http://localhost:3000";
const FORBIDDEN = "Diese Anfrage kam nicht von dieser Seite.";

type Person = { id: string; isAdmin: boolean };
let anna: Person, bert: Person;
let annaSession: string, bertSession: string;

function post(pathname: string, init: Parameters<typeof browserRequest>[1] = {}): Request {
  return browserRequest(`${SITE}${pathname}`, { method: "POST", ...init });
}

/** Eine Aufnahme mit Datei auf der Platte, wie nach dem Verarbeiten. */
function recording(ownerId: string): { id: string; file: string } {
  const id = makeMedia(ownerId, "audio");
  const storageKey = `${id}.m4a`;
  db.update(schema.media).set({ storageKey }).where(eq(schema.media.id, id)).run();
  const file = path.join(mediaDir(), storageKey);
  writeFileSync(file, "inhalt");
  return { id, file };
}

function mediaRow(id: string) {
  return db.select().from(schema.media).where(eq(schema.media.id, id)).get();
}

function presenceKeys(): string[] {
  return db.select({ key: schema.presence.key }).from(schema.presence).all().map((row) => row.key).sort();
}

/** Ein Körper, der sich merkt, ob jemand ihn zu lesen begonnen hat. */
function watchedBody(content: string): { body: ReadableStream<Uint8Array>; wasRead: () => boolean } {
  let read = false;
  // „highWaterMark: 0“: der Strom holt nichts auf Vorrat – `pull` läuft erst, wenn wirklich jemand liest.
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        read = true;
        controller.enqueue(new TextEncoder().encode(content));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  return { body, wasRead: () => read };
}

beforeAll(() => {
  anna = makeUser("anna");
  bert = makeUser("bert");
  annaSession = makeSession(anna.id).secret;
  bertSession = makeSession(bert.id).secret;
});

beforeEach(() => {
  resetAllRateLimits();
});

/* ─────────────────────────────── Herkunftsprüfung ─────────────────────────────── */

describe("verifyOrigin", () => {
  const request = (headers: Record<string, string>) => new Request(`${SITE}/api/pulse`, { method: "POST", headers });

  it("ohne APP_ORIGIN: der Host von Origin muss der angefragte Host sein", () => {
    expect(verifyOrigin(request({ host: "localhost:3000", origin: "http://localhost:3000" }))).toBe(true);
    expect(verifyOrigin(request({ host: "thinkle.example", origin: "https://thinkle.example" }))).toBe(true);
    // Ohne Origin, mit „null“ (Sandbox, Datei, manche Weiterleitungen) oder mit Unsinn: abgelehnt.
    expect(verifyOrigin(request({ host: "localhost:3000" }))).toBe(false);
    expect(verifyOrigin(request({ host: "localhost:3000", origin: "null" }))).toBe(false);
    expect(verifyOrigin(request({ host: "localhost:3000", origin: "" }))).toBe(false);
    expect(verifyOrigin(request({ host: "localhost:3000", origin: "localhost:3000" }))).toBe(false);
    expect(verifyOrigin(request({ host: "localhost:3000", origin: "kein url" }))).toBe(false);
    // Fremde Seite, anderer Port, Namen, die nur ähnlich aussehen.
    expect(verifyOrigin(request({ host: "thinkle.example", origin: "https://boese.example" }))).toBe(false);
    expect(verifyOrigin(request({ host: "localhost:3000", origin: "http://localhost:4000" }))).toBe(false);
    expect(verifyOrigin(request({ host: "thinkle.example", origin: "https://thinkle.example.boese.example" }))).toBe(false);
    expect(verifyOrigin(request({ host: "thinkle.example", origin: "https://boese.example/?thinkle.example" }))).toBe(false);
    expect(verifyOrigin(request({ host: "thinkle.example", origin: "https://thinkle.example@boese.example" }))).toBe(false);
    expect(verifyOrigin(request({ host: "thinkle.example", origin: "https://xthinkle.example" }))).toBe(false);
  });

  it("ohne APP_ORIGIN hinter einem Proxy: es zählt der erste Eintrag von X-Forwarded-Host, nicht der interne Host", () => {
    const proxied = { host: "app:3000", "x-forwarded-host": "thinkle.example" };
    expect(verifyOrigin(request({ ...proxied, origin: "https://thinkle.example" }))).toBe(true);
    expect(verifyOrigin(request({ ...proxied, origin: "http://app:3000" }))).toBe(false);
    expect(verifyOrigin(request({ ...proxied, origin: "https://boese.example" }))).toBe(false);
    expect(verifyOrigin(request({ host: "app:3000", "x-forwarded-host": "thinkle.example, boese.example", origin: "https://thinkle.example" }))).toBe(true);
    expect(verifyOrigin(request({ host: "app:3000", "x-forwarded-host": "thinkle.example, boese.example", origin: "https://boese.example" }))).toBe(false);
    // Ein leerer Kopf zählt nicht: dann gilt wieder der Host.
    expect(verifyOrigin(request({ host: "app:3000", "x-forwarded-host": "", origin: "http://app:3000" }))).toBe(true);
  });

  it("ohne APP_ORIGIN glaubt die Prüfung dem Kopf X-Forwarded-Host – wer ihn mitschicken kann, kommt durch (darum im Betrieb APP_ORIGIN)", () => {
    // Ein Browser lässt eine fremde Seite diesen Kopf nicht ohne Vorabfrage setzen, und der Proxy überschreibt ihn.
    // Ohne Proxy davor und ohne APP_ORIGIN gäbe es diese Sicherheit nicht – das hält dieser Test fest.
    expect(verifyOrigin(request({ host: "thinkle.example", "x-forwarded-host": "boese.example", origin: "https://boese.example" }))).toBe(true);
  });

  it("mit APP_ORIGIN: Origin muss genau passen – Host und X-Forwarded-Host spielen keine Rolle mehr", async () => {
    await withEnv({ APP_ORIGIN: "https://thinkle.example/" }, async () => {
      const { verifyOrigin: verify } = await import("@/server/request");
      expect(verify(request({ host: "app:3000", origin: "https://thinkle.example" }))).toBe(true);
      expect(verify(request({ host: "thinkle.example", origin: "https://thinkle.example" }))).toBe(true);
      // Passt zum Host, aber nicht zur eingestellten Adresse.
      expect(verify(request({ host: "app:3000", origin: "http://app:3000" }))).toBe(false);
      expect(verify(request({ host: "boese.example", origin: "https://boese.example" }))).toBe(false);
      // Ein mitgeschickter X-Forwarded-Host öffnet nichts.
      expect(verify(request({ host: "thinkle.example", "x-forwarded-host": "boese.example", origin: "https://boese.example" }))).toBe(false);
      // Anderes Protokoll, anderer Port, Schreibweisen, die ein Browser nie schickt.
      expect(verify(request({ host: "thinkle.example", origin: "http://thinkle.example" }))).toBe(false);
      expect(verify(request({ host: "thinkle.example", origin: "https://thinkle.example:8443" }))).toBe(false);
      expect(verify(request({ host: "thinkle.example", origin: "https://thinkle.example/" }))).toBe(false);
      expect(verify(request({ host: "thinkle.example", origin: "https://THINKLE.example" }))).toBe(false);
      expect(verify(request({ host: "thinkle.example", origin: "null" }))).toBe(false);
      expect(verify(request({ host: "thinkle.example" }))).toBe(false);
    });
  });
});

describe("Jede schreibende Route lehnt fremde Herkunft ab – auch mit gültiger Sitzung, und ohne etwas zu tun", () => {
  const guest = "g".repeat(20);
  let target: { id: string; file: string };

  beforeAll(() => {
    target = recording(anna.id);
  });

  const routes: Array<[name: string, call: (headers: Record<string, string>) => Promise<Response>]> = [
    ["POST /api/media", (headers) => uploadMedia(post("/api/media?kind=audio", { session: annaSession, headers, body: "keine aufnahme" }))],
    ["DELETE /api/media/<Kennung>", (headers) => discardMedia(browserRequest(`${SITE}/api/media/${target.id}`, { method: "DELETE", session: annaSession, headers }), { params: Promise.resolve({ id: target.id }) })],
    ["POST /api/pulse", (headers) => pulse(post("/api/pulse", { session: annaSession, headers, body: JSON.stringify({ guest }) }))],
    ["POST /api/pulse (Abschied)", (headers) => pulse(post("/api/pulse", { headers, body: JSON.stringify({ guest, leave: true }) }))],
  ];
  const origins: Array<[name: string, headers: Record<string, string>]> = [
    ["ohne Origin", {}],
    ["mit fremdem Origin", { origin: "https://boese.example" }],
    ["mit Origin „null“", { origin: "null" }],
    ["mit einem Origin, der nur ähnlich heißt", { origin: "http://localhost:3000.boese.example" }],
    ["mit dem richtigen Namen auf anderem Port", { origin: "http://localhost:4000" }],
  ];

  for (const [route, call] of routes) {
    for (const [name, headers] of origins) {
      it(`${route} ${name}: 403`, async () => {
        // Die Zeile des Gastes gibt es, damit der Abschied etwas zu entfernen hätte.
        db.insert(schema.presence).values({ key: presenceKey({ guest })!, userId: null, postId: null, lastSeen: Date.now() }).onConflictDoNothing().run();
        const before = databaseSnapshot();
        const files = readdirSync(mediaDir());
        const response = await call(headers);
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ error: FORBIDDEN });
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(databaseSnapshot()).toEqual(before);
        expect(readdirSync(mediaDir())).toEqual(files);
      });
    }
  }

  it("fremde Anfragen verbrauchen keine Grenze: danach kommt das Mitglied selbst noch durch", async () => {
    for (let attempt = 0; attempt < PULSE_RATE.perClient.limit + 5; attempt += 1) {
      expect((await pulse(post("/api/pulse", { client: "198.51.100.1", headers: { origin: "https://boese.example" }, body: "{}" }))).status).toBe(403);
    }
    expect((await pulse(post("/api/pulse", { client: "198.51.100.1", headers: { origin: SITE }, body: "{}" }))).status).toBe(200);
  });

  it("mit APP_ORIGIN zählt nur diese Adresse: ein Origin, der zum Host passt, genügt nicht – auch nicht mit X-Forwarded-Host", async () => {
    await withEnv({ APP_ORIGIN: "https://thinkle.example" }, async () => {
      const routeModule = await import("@/app/api/pulse/route");
      const media = await import("@/app/api/media/[id]/route");
      const context = { params: Promise.resolve({ id: target.id }) };
      const before = databaseSnapshot();
      const attempts: Record<string, string>[] = [{ origin: SITE }, { origin: "https://boese.example", "x-forwarded-host": "boese.example" }, { origin: "http://thinkle.example" }];
      for (const headers of attempts) {
        expect((await routeModule.POST(post("/api/pulse", { headers, body: JSON.stringify({ guest }) }))).status).toBe(403);
        expect((await media.DELETE(browserRequest(`${SITE}/api/media/${target.id}`, { method: "DELETE", session: annaSession, headers }), context)).status).toBe(403);
      }
      expect(databaseSnapshot()).toEqual(before);
      // Die eingestellte Adresse kommt durch, gleich unter welchem internen Host der Server läuft.
      expect((await routeModule.POST(post("/api/pulse", { headers: { origin: "https://thinkle.example", host: "app:3000" }, body: "{}" }))).status).toBe(200);
    });
  });

  it("ohne APP_ORIGIN hinter einem Proxy: die öffentliche Adresse aus X-Forwarded-Host kommt durch", async () => {
    const proxied = { host: "app:3000", "x-forwarded-host": "thinkle.example" };
    expect((await pulse(post("/api/pulse", { headers: { ...proxied, origin: "https://thinkle.example" }, body: "{}" }))).status).toBe(200);
    expect((await pulse(post("/api/pulse", { headers: { ...proxied, origin: "http://app:3000" }, body: "{}" }))).status).toBe(403);
  });
});

/* ─────────────────────────────── Aufnahmen ─────────────────────────────── */

describe("POST /api/media", () => {
  const send = (query: string, init: Parameters<typeof browserRequest>[1] = {}) => {
    const { headers, ...rest } = init;
    return uploadMedia(post(`/api/media${query}`, { ...rest, headers: { origin: SITE, ...(headers as Record<string, string> | undefined) } }));
  };

  it("ohne Sitzung: 401, und der Körper wird nicht gelesen", async () => {
    const watched = watchedBody("x".repeat(2000));
    const before = databaseSnapshot();
    const response = await send("?kind=audio", { body: watched.body });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Melde dich an, um eine Aufnahme zu teilen.", code: "unauthorized" });
    // „close“ hält den Browser davon ab, den Rest weiter zu senden.
    expect(response.headers.get("connection")).toBe("close");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(watched.wasRead()).toBe(false);
    expect(databaseSnapshot()).toEqual(before);
  });

  it("mit abgelaufener Sitzung: 401", async () => {
    const expired = makeSession(anna.id);
    db.update(schema.sessions).set({ expiresAt: Date.now() - 1 }).where(eq(schema.sessions.id, expired.id)).run();
    expect((await send("?kind=audio", { session: expired.secret, body: "x" })).status).toBe(401);
  });

  it("unbekannte Form, unlesbare oder zu große Länge: abgelehnt, bevor ein Byte gelesen wird", async () => {
    const cases: Array<[query: string, headers: Record<string, string>, status: number, code: string]> = [
      ["", {}, 400, "bad-kind"],
      ["?kind=bild", {}, 400, "bad-kind"],
      ["?kind=audio", { "x-upload-length": "viel" }, 400, "incomplete"],
      ["?kind=audio", { "x-upload-length": "-5" }, 400, "incomplete"],
      ["?kind=audio", { "x-upload-length": "999999999999" }, 413, "too-large"],
      ["?kind=video", { "content-length": "999999999999" }, 413, "too-large"],
    ];
    for (const [query, headers, status, code] of cases) {
      const watched = watchedBody("x".repeat(100));
      const before = databaseSnapshot();
      const response = await send(query, { session: annaSession, headers, body: watched.body });
      expect([query, headers, response.status]).toEqual([query, headers, status]);
      expect(await response.json()).toMatchObject({ code });
      expect(watched.wasRead()).toBe(false);
      expect(databaseSnapshot()).toEqual(before);
    }
  });

  it("was keine Aufnahme ist, wird nicht gespeichert: 415, keine Zeile, keine Datei", async () => {
    const files = readdirSync(mediaDir());
    const before = databaseSnapshot();
    for (const body of ["<html><script>alert(1)</script></html>", "MZ\u0090\u0000 keine Aufnahme, sondern ein Programm", "%PDF-1.7"]) {
      const response = await send("?kind=audio", { session: annaSession, body });
      expect(response.status).toBe(415);
      expect(await response.json()).toMatchObject({ code: "unsupported-type" });
    }
    expect((await send("?kind=audio", { session: annaSession, headers: { "x-upload-length": "0" }, body: "" })).status).toBe(400);
    expect(readdirSync(mediaDir())).toEqual(files);
    expect(databaseSnapshot()).toEqual(before);
  });

  it("20 Versuche in zehn Minuten, der 21. bekommt 429 mit Retry-After – gezählt wird je Mitglied", async () => {
    expect(RATE.uploadPerUser).toEqual({ limit: 20, windowMs: 10 * 60_000 });
    for (let attempt = 1; attempt <= 20; attempt += 1) {
      expect((await send("?kind=audio", { session: annaSession, body: "keine aufnahme" })).status).toBe(415);
    }
    const watched = watchedBody("x".repeat(100));
    const refused = await send("?kind=audio", { session: annaSession, body: watched.body });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("600");
    expect(await refused.json()).toEqual({ error: "Das waren viele Aufnahmen in kurzer Zeit. Versuch es in 10 Minuten noch einmal.", code: "rate-limited" });
    expect(watched.wasRead()).toBe(false);
    // Bert ist davon nicht betroffen; und was schon an Form oder Größe scheitert, zählt nicht mit.
    expect((await send("?kind=audio", { session: bertSession, body: "keine aufnahme" })).status).toBe(415);
    resetAllRateLimits();
    for (let attempt = 1; attempt <= 25; attempt += 1) expect((await send("?kind=bild", { session: annaSession, body: "x" })).status).toBe(400);
    expect((await send("?kind=audio", { session: annaSession, body: "keine aufnahme" })).status).toBe(415);
  });
});

describe("GET und DELETE /api/media/<Kennung>", () => {
  const context = (id: string) => ({ params: Promise.resolve({ id }) });
  const status = (id: string, session?: string) => mediaStatus(browserRequest(`${SITE}/api/media/${id}`, { session }), context(id));
  const discard = (id: string, session?: string) => discardMedia(browserRequest(`${SITE}/api/media/${id}`, { method: "DELETE", session, headers: { origin: SITE } }), context(id));

  it("ohne Sitzung: 401 – für beide, und die Aufnahme bleibt", async () => {
    const target = recording(anna.id);
    expect((await status(target.id)).status).toBe(401);
    const response = await discard(target.id);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Melde dich an, um deine Aufnahme zu verwerfen.", code: "unauthorized" });
    expect(mediaRow(target.id)).toBeDefined();
    expect(existsSync(target.file)).toBe(true);
  });

  it("fremde Aufnahme: sieht aus wie eine, die es nicht gibt (404) – und bleibt samt Datei", async () => {
    const target = recording(anna.id);
    const before = databaseSnapshot();
    const foreign = await discard(target.id, bertSession);
    const unknown = await discard("gibtesnicht1234", bertSession);
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual(await unknown.json());
    expect((await status(target.id, bertSession)).status).toBe(404);
    for (const malformed of ["../../etc/passwd", "KURZ", "x".repeat(25), ""]) {
      expect((await discard(malformed, bertSession)).status).toBe(404);
      expect((await status(malformed, bertSession)).status).toBe(404);
    }
    expect(databaseSnapshot()).toEqual(before);
    expect(existsSync(target.file)).toBe(true);
  });

  it("eigene Aufnahme: der Stand ist zu lesen; verwerfen entfernt Zeile und Datei (204)", async () => {
    const target = recording(anna.id);
    const seen = await status(target.id, annaSession);
    expect(seen.status).toBe(200);
    expect(await seen.json()).toMatchObject({ id: target.id, status: "ready" });
    const response = await discard(target.id, annaSession);
    expect(response.status).toBe(204);
    expect(mediaRow(target.id)).toBeUndefined();
    expect(existsSync(target.file)).toBe(false);
    // Ein zweites Mal gibt es sie nicht mehr.
    expect((await discard(target.id, annaSession)).status).toBe(404);
  });

  it("eine geteilte Aufnahme lässt sich nicht verwerfen: 409, sie gehört zum Beitrag", async () => {
    const target = recording(anna.id);
    const shared = createThinkle({ authorId: anna.id, kind: "audio", body: "Mit dieser Aufnahme geteilt.", mediaId: target.id });
    expect(shared.ok).toBe(true);
    const response = await discard(target.id, annaSession);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "in-use" });
    expect(mediaRow(target.id)).toBeDefined();
    expect(existsSync(target.file)).toBe(true);
  });
});

/* ─────────────────────────────── Wer eine Aufnahme abrufen darf ─────────────────────────────── */

describe("GET /media/<Kennung>, /media/<Kennung>/poster und GET /api/media/<Kennung>: Abruf durch andere", () => {
  const BYTES = "bewegtes bild";
  const POSTER = "standbild";
  const context = (id: string) => ({ params: Promise.resolve({ id }) });
  const ask = (handler: typeof playRecording, suffix: string) => (id: string, session?: string, headers: Record<string, string> = {}, method = "GET") =>
    handler(browserRequest(`${SITE}/media/${id}${suffix}`, { method, session, headers }), context(id));
  const file = ask(playRecording, "");
  const poster = ask(playPoster, "/poster");
  const state = (id: string, session?: string) => mediaStatus(browserRequest(`${SITE}/api/media/${id}`, { session }), context(id));

  /** Ein fertiges Video samt Standbild auf der Platte. */
  function video(ownerId: string): string {
    const id = makeMedia(ownerId, "video");
    db.update(schema.media).set({ storageKey: `${id}.mp4`, posterKey: `${id}p.jpg` }).where(eq(schema.media.id, id)).run();
    writeFileSync(path.join(mediaDir(), `${id}.mp4`), BYTES);
    writeFileSync(path.join(mediaDir(), `${id}p.jpg`), POSTER);
    return id;
  }

  /** Alles, woran sich eine Antwort von der auf eine erfundene Kennung unterscheiden könnte. */
  async function fingerprint(response: Response) {
    return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
  }

  /** Datei, Standbild und Stand sind für diese Sitzung nicht zu bekommen – auf keinem Weg, und ohne Hinweis, dass es die Aufnahme gibt. */
  async function expectLocked(id: string, session: string | undefined) {
    const unknown = "gibtesnicht1234";
    expect(await fingerprint(await file(id, session))).toEqual(await fingerprint(await file(unknown, session)));
    expect(await fingerprint(await poster(id, session))).toEqual(await fingerprint(await poster(unknown, session)));
    expect((await file(id, session)).status).toBe(404);
    // Auch nicht stückweise, nicht nur die Kopfzeilen und nicht über eine erratene Kennung des Inhalts.
    const attempts: Array<Record<string, string>> = [{ range: "bytes=0-3" }, { range: "bytes=-1" }, { "if-none-match": "*" }, { "if-range": `"${id}"`, range: "bytes=0-" }];
    for (const headers of attempts) {
      for (const response of [await file(id, session, headers), await poster(id, session, headers)]) {
        expect(response.status).toBe(404);
        expect(await response.text()).toBe("Nicht gefunden.");
        for (const name of ["etag", "content-range", "last-modified", "x-media-length", "accept-ranges"]) expect(response.headers.get(name), name).toBeNull();
      }
    }
    for (const response of [await ask(headRecording, "")(id, session, {}, "HEAD"), await ask(headPoster, "/poster")(id, session, {}, "HEAD")]) {
      expect(response.status).toBe(404);
      expect(response.headers.get("x-media-length")).toBeNull();
    }
    // Den Stand gibt es nur für die Person, der die Aufnahme gehört: Gäste 401, alle anderen wie „gibt es nicht“.
    const seen = await state(id, session);
    expect(seen.status).toBe(session ? 404 : 401);
    if (session) expect(await seen.json()).toEqual(await (await state(unknown, session)).json());
    else expect(JSON.stringify(await seen.json())).not.toContain(id);
  }

  async function expectPlayable(id: string, session: string | undefined, cache: "öffentlich" | "nur für sie") {
    const played = await file(id, session);
    expect(played.status).toBe(200);
    expect(played.headers.get("cache-control")).toBe(cache === "öffentlich" ? "private, max-age=3600, no-transform" : "private, no-cache, no-transform");
    expect(await played.text()).toBe(BYTES);
    const still = await poster(id, session);
    expect(still.status).toBe(200);
    expect(await still.text()).toBe(POSTER);
  }

  let chefin: Person, chefinSession: string;
  beforeAll(() => {
    chefin = makeUser("chefin", { role: "admin" });
    chefinSession = makeSession(chefin.id).secret;
  });

  it("hochgeladen, nie geteilt: nur die Person, der sie gehört – kein Gast, kein anderes Mitglied, auch die Moderation nicht", async () => {
    const id = video(anna.id);
    await expectLocked(id, undefined);
    await expectLocked(id, bertSession);
    await expectLocked(id, chefinSession);
    // Abgelaufene oder erfundene Sitzung: wie ein Gast.
    expect((await file(id, "erfundenes-cookie")).status).toBe(404);
    await expectPlayable(id, annaSession, "nur für sie");
    expect((await state(id, annaSession)).status).toBe(200);
  });

  it("noch nicht fertig oder gescheitert: für niemanden abspielbar, auch nicht für die Person selbst", async () => {
    const id = video(anna.id);
    for (const status of ["uploaded", "processing", "failed"] as const) {
      db.update(schema.media).set({ status }).where(eq(schema.media.id, id)).run();
      for (const session of [undefined, bertSession, chefinSession, annaSession]) {
        expect((await file(id, session)).status, `${status}`).toBe(404);
        expect((await poster(id, session)).status, `${status}`).toBe(404);
      }
    }
  });

  it("geteilt und veröffentlicht: alle – und sobald der Beitrag ausgeblendet ist, nur noch Verfasserin und Moderation", async () => {
    // Ein eigenes Konto: Das Ausblenden schickt ihm eine Mitteilung.
    const dora = makeUser("dora");
    const doraSession = makeSession(dora.id).secret;
    const id = video(dora.id);
    const shared = createThinkle({ authorId: dora.id, kind: "video", body: "Ein Video, das später ausgeblendet wird.", mediaId: id });
    expect(shared.ok).toBe(true);
    for (const session of [undefined, bertSession, chefinSession, doraSession]) await expectPlayable(id, session, "öffentlich");
    // Der Stand bleibt auch bei einer öffentlichen Aufnahme Sache der Person, der sie gehört.
    expect((await state(id)).status).toBe(401);
    expect((await state(id, bertSession)).status).toBe(404);

    expect(shared.ok && hidePostAsAdmin(shared.id, chefin.id, "Verstößt gegen die Richtlinien.")).toMatchObject({ ok: true });
    await expectLocked(id, undefined);
    await expectLocked(id, bertSession);
    await expectPlayable(id, doraSession, "nur für sie");
    await expectPlayable(id, chefinSession, "nur für sie");
  });

  it("Konto gesperrt: seine veröffentlichten Aufnahmen sieht nur noch die Moderation – auch das Konto selbst nicht mehr", async () => {
    const carla = makeUser("carla");
    const carlaSession = makeSession(carla.id).secret;
    const sharedId = video(carla.id);
    const unsharedId = video(carla.id);
    expect(createThinkle({ authorId: carla.id, kind: "video", body: "Geteilt, bevor das Konto gesperrt wurde.", mediaId: sharedId })).toMatchObject({ ok: true });
    await expectPlayable(sharedId, bertSession, "öffentlich");

    expect(suspendAccount(carla.id, chefin.id)).toMatchObject({ ok: true });
    await expectLocked(sharedId, undefined);
    await expectLocked(sharedId, bertSession);
    // Die alte Sitzung des gesperrten Kontos gilt nicht mehr: Es fragt wie ein Gast.
    for (const id of [sharedId, unsharedId]) {
      expect((await file(id, carlaSession)).status).toBe(404);
      expect((await poster(id, carlaSession)).status).toBe(404);
      expect((await state(id, carlaSession)).status).toBe(401);
    }
    await expectPlayable(sharedId, chefinSession, "nur für sie");
    // Nie Geteiltes eines gesperrten Kontos bleibt auch der Moderation verschlossen.
    await expectLocked(unsharedId, chefinSession);
  });
});

/* ─────────────────────────────── Herzschlag ─────────────────────────────── */

describe("POST /api/pulse", () => {
  const beat = (body: unknown, init: Parameters<typeof browserRequest>[1] = {}) => {
    const { headers, ...rest } = init;
    return pulse(post("/api/pulse", { client: "198.51.100.20", ...rest, headers: { origin: SITE, ...(headers as Record<string, string> | undefined) }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  };
  const guest = "a1b2c3d4e5f6g7h8i9j0";
  // Gespeichert wird nie der Zufallswert selbst, sondern der Schlüssel daraus.
  const guestKey = () => presenceKey({ guest })!;

  beforeEach(() => {
    db.delete(schema.presence).run();
  });

  it("Gäste zählen mit ihrem Zufallswert, Mitglieder mit ihrem Konto – was im Körper steht, ändert daran nichts", async () => {
    const asGuest = await beat({ guest });
    expect(asGuest.status).toBe(200);
    expect(await asGuest.json()).toEqual({ online: 1, here: null, unread: null });
    const asMember = await beat({ guest: "z".repeat(20) }, { session: annaSession });
    expect(await asMember.json()).toEqual({ online: 2, here: null, unread: 0 });
    expect(presenceKeys()).toEqual([guestKey(), `u:${anna.id}`].sort());
    // Ohne Gastwert und ohne Sitzung wird nur gezählt, nichts gespeichert.
    expect(await (await beat("")).json()).toEqual({ online: 2, here: null, unread: null });
    expect(presenceKeys()).toHaveLength(2);
  });

  it("der Abschied entfernt genau die Zeile des Gastes – nie die eines Mitglieds", async () => {
    await beat({ guest });
    await beat({}, { session: annaSession });
    // Auch aus Annas Sitzung heraus gilt der Abschied nur dem Gastwert.
    const left = await beat({ guest, leave: true }, { session: annaSession });
    expect(left.status).toBe(204);
    expect(presenceKeys()).toEqual([`u:${anna.id}`]);
    expect((await beat({ leave: true }, { session: annaSession })).status).toBe(204);
    expect((await beat({ guest: "unbekannterwert12345", leave: true })).status).toBe(204);
    expect(presenceKeys()).toEqual([`u:${anna.id}`]);
  });

  it("alles, was kein Herzschlag ist, wird abgelehnt und speichert nichts", async () => {
    const cases: Array<[body: string, headers: Record<string, string>, status: number]> = [
      ["x".repeat(513), {}, 413],
      ["{}", { "content-length": "100000" }, 413],
      ["{kein json", {}, 400],
      ['"nur ein Text"', {}, 400],
      [JSON.stringify({ guest: "kurz" }), {}, 400],
      [JSON.stringify({ guest: "MIT-GROSSBUCHSTABEN-UND-STRICH" }), {}, 400],
      [JSON.stringify({ guest, postId: "../../admin" }), {}, 400],
      [JSON.stringify({ guest, leave: "ja" }), {}, 400],
      [JSON.stringify({ guest: { $ne: null } }), {}, 400],
    ];
    for (const [body, headers, status] of cases) {
      const response = await beat(body, { headers });
      expect([body.slice(0, 40), response.status]).toEqual([body.slice(0, 40), status]);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(presenceKeys()).toEqual([]);
  });

  it("reißt die Verbindung mitten im Herzschlag ab, endet die Anfrage still: kein Fehler, nichts gespeichert", async () => {
    // So meldet Node eine Anfrage, deren Körper nicht mehr ganz ankommt (Seite geschlossen, neu geladen, verlassen).
    const cutOff = (sent: string) => {
      let delivered = sent === "";
      return new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (!delivered) {
              delivered = true;
              controller.enqueue(new TextEncoder().encode(sent));
              return;
            }
            controller.error(Object.assign(new Error("aborted"), { code: "ECONNRESET" }));
          },
        },
        { highWaterMark: 0 },
      );
    };
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const sent of ["", '{"guest":"a1b2c3', JSON.stringify({ guest }), JSON.stringify({ guest, leave: true })]) {
        await beat({ guest: "bleibtstehen1234567890" });
        const response = await pulse(post("/api/pulse", { client: "198.51.100.21", headers: { origin: SITE }, body: cutOff(sent) }));
        expect([sent, response.status]).toEqual([sent, 400]);
        expect(await response.json()).toEqual({ error: "Die Anfrage wurde abgebrochen." });
        expect(response.headers.get("cache-control")).toBe("no-store");
        // Der halbe Herzschlag legt niemanden an – und ein halber Abschied streicht niemanden.
        expect(presenceKeys()).toEqual([presenceKey({ guest: "bleibtstehen1234567890" })]);
      }
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it("240 Herzschläge je Minute und Anschluss, der 241. bekommt 429 mit Retry-After", async () => {
    expect(PULSE_RATE.perClient).toEqual({ limit: 240, windowMs: 60_000 });
    for (let attempt = 1; attempt <= 240; attempt += 1) expect((await beat("", { client: "198.51.100.30" })).status).toBe(200);
    const refused = await beat("", { client: "198.51.100.30" });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(refused.headers.get("retry-after"))).toBeLessThanOrEqual(60);
    // Auch der Abschied geht durch dieselbe Grenze; ein anderer Anschluss ist nicht betroffen.
    expect((await beat({ guest, leave: true }, { client: "198.51.100.30" })).status).toBe(429);
    expect((await beat("", { client: "198.51.100.31" })).status).toBe(200);
  });

  it("je Anwesenheit 30 Herzschläge in der Minute – auch von wechselnden Anschlüssen", async () => {
    expect(PULSE_RATE.perPresence.limit).toBe(30);
    for (let attempt = 1; attempt <= 30; attempt += 1) expect((await beat({}, { session: bertSession, client: `198.51.100.${40 + attempt}` })).status).toBe(200);
    expect((await beat({}, { session: bertSession, client: "198.51.100.99" })).status).toBe(429);
    expect((await beat({}, { session: annaSession, client: "198.51.100.99" })).status).toBe(200);
  });
});
