import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Für einen einzigen Test (Verwerfen genau beim Fertigwerden) lässt sich hier etwas zwischen das
 * Umbenennen der fertigen Datei und den nächsten Schritt schieben. Sonst ist es das echte `rename`.
 */
const beforeRename: { current: ((from: string, to: string) => Promise<void>) | null } = { current: null };
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const rename: typeof real.rename = async (from, to) => {
    await beforeRename.current?.(String(from), String(to));
    return real.rename(from, to);
  };
  return { ...real, default: { ...real, rename }, rename };
});

import { limits } from "@/config/site";
import { db, schema } from "@/db";
import { PEAK_COUNT } from "@/lib/media/peaks";
import { probe } from "@/server/media/ffmpeg";
import { mediaDir, mediaPath } from "@/server/media/files";
import { failureCodeOf, recoverInterruptedMedia, sweepAbandonedMedia, whenMediaIdle } from "@/server/media/queue";
import { discardOwnMedia, discardSurplusMedia, MAX_UNSHARED_MEDIA, receiveUpload, toMediaStatus } from "@/server/media/store";
import { createThinkle } from "@/server/posts/mutations";

import { makeUser } from "../helpers/factories";
import { createReadyMedia, makeSampleFile, uploadFile } from "../helpers/media";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
/**
 * Diese Tests lassen ffmpeg wirklich arbeiten. Allein dauert der längste knapp fünf Sekunden – genau
 * die übliche Zeitgrenze; auf einer ausgelasteten Maschine scheiterten sie daran, nicht an der Sache.
 */
const FFMPEG_TIME = { timeout: 30_000 };

let dir: string;
let owner: { id: string };

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "thinkle-media-test-"));
  owner = makeUser("aufnahme");
});

afterAll(async () => {
  await whenMediaIdle();
  await rm(dir, { recursive: true, force: true });
});

function streamOf(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

/** Steht das Verzeichnis (moov) vor den Daten (mdat)? Dann kann das Abspielen sofort beginnen. */
function isFastStart(file: string): boolean {
  const bytes = readFileSync(file);
  const moov = bytes.indexOf("moov");
  const mdat = bytes.indexOf("mdat");
  return moov > 0 && mdat > 0 && moov < mdat;
}

function filesOf(id: string): string[] {
  return readdirSync(mediaDir()).filter((name) => name.startsWith(id));
}

// Steht bewusst ganz vorn: Nur hier ist die Datenbank dieser Datei noch leer.
describe("Aufräumen bei leerer Datenbank", () => {
  it("lässt fertige Dateien liegen, solange die Datenbank keine einzige Aufnahme kennt", async () => {
    expect(db.select().from(schema.media).all()).toEqual([]);
    const now = Date.now();
    const longAgo = new Date(now - 3 * 24 * 60 * 60 * 1000);
    // So sähe es aus, wenn jemand die Datenbank ersetzt hat und die Aufnahmen noch im Ordner liegen.
    const recording = path.join(mediaDir(), "vorherda000001.m4a");
    const unfinished = path.join(mediaDir(), "vorherda000002up.part");
    for (const file of [recording, unfinished]) {
      writeFileSync(file, "ton");
      utimesSync(file, longAgo, longAgo);
    }
    expect(await sweepAbandonedMedia(now)).toEqual({ removed: 0, partsRemoved: 1, orphansRemoved: 0 });
    expect(existsSync(recording)).toBe(true);
    expect(existsSync(unfinished)).toBe(false);
    await rm(recording, { force: true });
  });
});

describe.runIf(hasFfmpeg)("Verarbeitung von Aufnahmen", FFMPEG_TIME, () => {
  it("macht aus WebM/Opus eine M4A-Datei mit AAC, Dauer und Wellenform", async () => {
    const file = await makeSampleFile(dir, "audio", { seconds: 4, format: "webm" });
    const { outcome, media } = await uploadFile(owner.id, "audio", file);
    expect(outcome).toMatchObject({ ok: true, media: { status: "uploaded", kind: "audio" } });
    expect(media).toMatchObject({ status: "ready", mime: "audio/mp4", width: null, height: null, posterKey: null });
    expect(media!.storageKey).toBe(`${media!.id}.m4a`);
    expect(Math.abs(media!.durationMs - 4000)).toBeLessThan(250);
    expect(media!.peaks).toHaveLength(PEAK_COUNT);
    expect(media!.peaks!.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(Math.max(...media!.peaks!)).toBe(1);
    // Der Ton schwillt an und ab: die Wellenform ist nicht flach.
    expect(Math.min(...media!.peaks!)).toBeLessThan(0.6);

    const info = await probe(mediaPath(media!.storageKey), "mov");
    expect(info.audio).toMatchObject({ codec: "aac", sampleRate: 48000 });
    expect(info.video).toBeUndefined();
    expect(isFastStart(mediaPath(media!.storageKey))).toBe(true);
    // Die hochgeladene Datei und alle Zwischendateien sind weg.
    expect(filesOf(media!.id)).toEqual([`${media!.id}.m4a`]);
    expect(toMediaStatus(media!)).toMatchObject({ status: "ready", error: null, hasPoster: false });
  });

  it("verarbeitet MP4/AAC (Safari) und WAV und MP3", async () => {
    for (const format of ["mp4", "wav", "mp3"] as const) {
      const recording = await createReadyMedia(owner.id, "audio", { seconds: 2, format });
      expect(recording).toMatchObject({ status: "ready", mime: "audio/mp4" });
      expect(Math.abs(recording.durationMs - 2000)).toBeLessThan(250);
      expect((await probe(mediaPath(recording.storageKey), "mov")).audio?.codec).toBe("aac");
    }
  });

  it("macht aus WebM-Video ein MP4 mit H.264 und AAC, Standbild und Maßen", async () => {
    const recording = await createReadyMedia(owner.id, "video", { seconds: 2, format: "webm", size: "640x360" });
    expect(recording).toMatchObject({ status: "ready", mime: "video/mp4", width: 640, height: 360 });
    expect(recording.storageKey).toBe(`${recording.id}.mp4`);
    expect(recording.posterKey).toBe(`${recording.id}p.jpg`);
    expect(recording.peaks).toHaveLength(PEAK_COUNT);
    expect(Math.abs(recording.durationMs - 2000)).toBeLessThan(300);

    const info = await probe(mediaPath(recording.storageKey), "mov");
    expect(info.video).toMatchObject({ codec: "h264", pixFmt: "yuv420p", width: 640, height: 360 });
    expect(info.audio?.codec).toBe("aac");
    expect(isFastStart(mediaPath(recording.storageKey))).toBe(true);

    const poster = readFileSync(mediaPath(recording.posterKey!));
    expect([poster[0], poster[1], poster[2]]).toEqual([0xff, 0xd8, 0xff]);
    expect(toMediaStatus(recording).hasPoster).toBe(true);
  });

  it("verkleinert auf höchstens 720p und entfernt Metadaten wie den Aufnahmeort", async () => {
    const file = await makeSampleFile(dir, "video", {
      seconds: 1,
      format: "mp4",
      size: "1080x1920",
      metadata: { location: "+52.5200+013.4050/", "com.apple.quicktime.location.ISO6709": "+52.5200+013.4050/", title: "Geheim", artist: "Helene" },
    });
    const source = await probe(file, "mov");
    expect(source.tagNames).toContain("location");

    const { media } = await uploadFile(owner.id, "video", file);
    expect(media).toMatchObject({ status: "ready", width: 720, height: 1280 });
    const info = await probe(mediaPath(media!.storageKey), "mov");
    expect(info.video).toMatchObject({ width: 720, height: 1280, codec: "h264" });
    const personal = info.tagNames.filter((name) => !["major_brand", "minor_version", "compatible_brands", "handler_name", "vendor_id", "language", "encoder"].includes(name));
    expect(personal).toEqual([]);
    const bytes = readFileSync(mediaPath(media!.storageKey)).toString("latin1");
    expect(bytes.includes("+52.5200")).toBe(false);
    expect(bytes.includes("Geheim")).toBe(false);
  });

  it("übernimmt ein passendes H.264-Bild unverändert und kommt ohne Tonspur aus", async () => {
    const recording = await createReadyMedia(owner.id, "video", { seconds: 1, format: "mp4", size: "320x240", silent: true });
    expect(recording).toMatchObject({ status: "ready", width: 320, height: 240, peaks: null });
    expect(recording.posterKey).not.toBeNull();
  });

  it("lehnt eine zu lange Aufnahme ab", async () => {
    const file = await makeSampleFile(dir, "audio", { seconds: limits.audioSeconds + 8, format: "wav" });
    const { outcome, media } = await uploadFile(owner.id, "audio", file);
    expect(outcome.ok).toBe(true);
    expect(media).toMatchObject({ status: "failed" });
    expect(failureCodeOf(media!.id)).toBe("too-long");
    expect(toMediaStatus(media!).error).toMatch(/länger als erlaubt/);
    // Die Meldung nennt die Grenze.
    expect(toMediaStatus(media!).error).toContain("höchstens 3\u00a0Minuten");
    expect(filesOf(media!.id)).toEqual([]);
  });

  it("lässt eine Aufnahme knapp über der Grenze zu (Spielraum)", async () => {
    const recording = await createReadyMedia(owner.id, "audio", { seconds: limits.audioSeconds + 2, format: "wav" });
    expect(recording.status).toBe("ready");
  });

  it("lehnt ab, was nur wie eine Aufnahme beginnt", async () => {
    // Richtiger Dateianfang (ftyp), danach Unsinn.
    const fake = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(2000, 0x41)]);
    const outcome = await receiveUpload({ ownerId: owner.id, kind: "audio", body: streamOf(fake), declaredLength: fake.length });
    expect(outcome.ok).toBe(true);
    await whenMediaIdle();
    const id = outcome.ok ? outcome.media.id : "";
    const row = db.select().from(schema.media).where(eq(schema.media.id, id)).get();
    expect(row?.status).toBe("failed");
    expect(failureCodeOf(id)).toBe("unreadable");
    expect(filesOf(id)).toEqual([]);

    // Ein Video ohne Bild ist kein Video.
    const audioOnly = await makeSampleFile(dir, "audio", { seconds: 1, format: "mp4" });
    const second = await uploadFile(owner.id, "video", audioOnly);
    expect(second.media?.status).toBe("failed");
    expect(failureCodeOf(second.media!.id)).toBe("no-video");
  });
});

describe("Annahme von Uploads", () => {
  it("lehnt falsche Dateitypen am Dateianfang ab – egal, was behauptet wird", async () => {
    // Ein Konto ohne ältere Aufnahmen: so zeigt die Zahl der Dateien genau, was die Uploads
    // hinterlassen (ältere Reste eines Kontos weichen bei jedem Upload, siehe weiter unten).
    const sender = makeUser("absenderin");
    const before = readdirSync(mediaDir()).length;
    const text = Buffer.from("#EXTM3U\n#EXT-X-TARGETDURATION:10\nfile:///etc/passwd\n".repeat(4));
    expect(await receiveUpload({ ownerId: sender.id, kind: "audio", body: streamOf(text), declaredLength: text.length })).toMatchObject({ ok: false, status: 415, code: "unsupported-type" });
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]);
    expect(await receiveUpload({ ownerId: sender.id, kind: "video", body: streamOf(png), declaredLength: png.length })).toMatchObject({ ok: false, status: 415 });
    // Ton-Formate sind als Video nicht erlaubt.
    const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt "), Buffer.alloc(100)]);
    expect(await receiveUpload({ ownerId: sender.id, kind: "video", body: streamOf(wav), declaredLength: wav.length })).toMatchObject({ ok: false, status: 415 });
    expect(await receiveUpload({ ownerId: sender.id, kind: "audio", body: streamOf(Buffer.from("kurz")), declaredLength: 4 })).toMatchObject({ ok: false, status: 415 });
    expect(readdirSync(mediaDir()).length).toBe(before);
  });

  it("lehnt Leeres und Abgeschnittenes ab", async () => {
    expect(await receiveUpload({ ownerId: owner.id, kind: "audio", body: null, declaredLength: null })).toMatchObject({ ok: false, status: 400, code: "empty" });
    expect(await receiveUpload({ ownerId: owner.id, kind: "audio", body: streamOf(), declaredLength: null })).toMatchObject({ ok: false, status: 400, code: "empty" });
    const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt "), Buffer.alloc(100)]);
    expect(await receiveUpload({ ownerId: owner.id, kind: "audio", body: streamOf(wav), declaredLength: wav.length + 50 })).toMatchObject({ ok: false, status: 400, code: "incomplete" });
    expect(readdirSync(mediaDir()).filter((name) => name.endsWith(".part"))).toEqual([]);
  });

  it("setzt die Größengrenze durch – angekündigt und beim Mitlesen", async () => {
    expect(await receiveUpload({ ownerId: owner.id, kind: "audio", body: streamOf(Buffer.alloc(10)), declaredLength: limits.audioBytes + 1 })).toMatchObject({ ok: false, status: 413, code: "too-large" });

    // Ohne Ankündigung: der Strom wird abgebrochen, sobald er die Grenze überschreitet.
    const head = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt "), Buffer.alloc(1024 * 1024 - 16)]);
    const megabyte = Buffer.alloc(1024 * 1024, 1);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(sent === 0 ? head : megabyte);
        sent += 1;
        if (sent > 200) controller.close();
      },
    });
    const outcome = await receiveUpload({ ownerId: owner.id, kind: "audio", body: endless, declaredLength: null });
    expect(outcome).toMatchObject({ ok: false, status: 413, code: "too-large" });
    // Nicht alles gelesen: höchstens ein paar Megabyte über der Grenze.
    expect(sent).toBeLessThan(limits.audioBytes / (1024 * 1024) + 8);
    expect(readdirSync(mediaDir()).filter((name) => name.endsWith(".part"))).toEqual([]);
  });
});

describe("Höchstens fünf ungeteilte Aufnahmen je Konto", () => {
  const MINUTE = 60_000;
  // Sieht am Anfang aus wie eine WAV-Datei: wird angenommen (die Verarbeitung scheitert später,
  // die Zeile bleibt – genau so ein Rest, wie er sich ansammeln könnte).
  const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt "), Buffer.alloc(100)]);

  async function upload(ownerId: string): Promise<string> {
    const outcome = await receiveUpload({ ownerId, kind: "audio", body: streamOf(wav), declaredLength: wav.length });
    expect(outcome).toMatchObject({ ok: true });
    await whenMediaIdle();
    return outcome.ok ? outcome.media.id : "";
  }

  /** Eine fertige Aufnahme samt Datei, die schon eine Weile liegt. */
  function leftover(ownerId: string, id: string, createdAt: number): string {
    writeFileSync(mediaPath(`${id}.m4a`), "ton");
    db.insert(schema.media).values({ id, ownerId, kind: "audio", mime: "audio/mp4", sizeBytes: 3, durationMs: 1000, storageKey: `${id}.m4a`, status: "ready", createdAt }).run();
    return id;
  }

  /** Die nie geteilten Aufnahmen eines Kontos, älteste zuerst. */
  function unsharedOf(ownerId: string): string[] {
    return db
      .select({ id: schema.media.id })
      .from(schema.media)
      .leftJoin(schema.posts, eq(schema.posts.mediaId, schema.media.id))
      .where(and(eq(schema.media.ownerId, ownerId), isNull(schema.posts.id)))
      .orderBy(schema.media.createdAt)
      .all()
      .map((row) => row.id);
  }

  it("verwirft bei einem weiteren Upload zuerst die ältesten Reste – Geteiltes und Fremdes bleibt", async () => {
    expect(MAX_UNSHARED_MEDIA).toBe(5);
    const collector = makeUser("sammlerin");
    const neighbour = makeUser("nachbarin");
    const now = Date.now();

    const shared = leftover(collector.id, "geteilt0000001", now - 60 * MINUTE);
    expect(createThinkle({ authorId: collector.id, kind: "audio", body: "Längst geteilt", mediaId: shared })).toMatchObject({ ok: true });
    // rest0000000001 ist die älteste, rest0000000007 die jüngste.
    const rests = [1, 2, 3, 4, 5, 6, 7].map((n) => leftover(collector.id, `rest000000000${n}`, now - (30 - n) * MINUTE));
    const foreign = [1, 2, 3, 4, 5, 6].map((n) => leftover(neighbour.id, `fremd00000000${n}`, now - (50 - n) * MINUTE));

    const fresh = await upload(collector.id);

    expect(unsharedOf(collector.id)).toEqual([...rests.slice(3), fresh]);
    for (const gone of rests.slice(0, 3)) expect(filesOf(gone)).toEqual([]);
    for (const kept of rests.slice(3)) expect(filesOf(kept)).toEqual([`${kept}.m4a`]);
    // Geteiltes zählt nicht mit und bleibt, ebenso alles, was anderen gehört.
    expect(db.select().from(schema.media).where(eq(schema.media.id, shared)).get()).toBeDefined();
    expect(filesOf(shared)).toEqual([`${shared}.m4a`]);
    expect(unsharedOf(neighbour.id)).toEqual(foreign);
  });

  it("zieht die Grenze genau bei fünf: drei oder vier Reste bleiben, von fünf weicht die älteste", async () => {
    const now = Date.now();
    const three = makeUser("dreireste");
    const threeRests = [1, 2, 3].map((n) => leftover(three.id, `drei000000000${n}`, now - (20 - n) * MINUTE));
    const threeFresh = await upload(three.id);
    expect(unsharedOf(three.id)).toEqual([...threeRests, threeFresh]);

    const four = makeUser("vierreste");
    const fourRests = [1, 2, 3, 4].map((n) => leftover(four.id, `vier000000000${n}`, now - (20 - n) * MINUTE));
    const fourFresh = await upload(four.id);
    expect(unsharedOf(four.id)).toEqual([...fourRests, fourFresh]);

    const five = makeUser("fuenfreste");
    const fiveRests = [1, 2, 3, 4, 5].map((n) => leftover(five.id, `fuenf00000000${n}`, now - (20 - n) * MINUTE));
    const fiveFresh = await upload(five.id);
    expect(unsharedOf(five.id)).toEqual([...fiveRests.slice(1), fiveFresh]);
    expect(filesOf(fiveRests[0]!)).toEqual([]);
  });

  it("ein abgelehnter Upload hinterlässt nichts von sich – und macht doch Platz wie jeder andere", async () => {
    const now = Date.now();
    const refusedOne = makeUser("abgelehnte");
    const rests = [1, 2, 3, 4, 5].map((n) => leftover(refusedOne.id, `abgel00000000${n}`, now - (20 - n) * MINUTE));
    const shared = leftover(refusedOne.id, "abgelgeteilt01", now - 60 * MINUTE);
    expect(createThinkle({ authorId: refusedOne.id, kind: "audio", body: "Längst geteilt", mediaId: shared })).toMatchObject({ ok: true });
    const rowsBefore = db.select().from(schema.media).all().length;
    const filesBefore = readdirSync(mediaDir()).sort();
    const send = (body: Buffer, declaredLength: number | null) => receiveUpload({ ownerId: refusedOne.id, kind: "audio", body: streamOf(body), declaredLength });

    // Schon an der Ankündigung gescheitert (zu groß, leer): Der Server hat noch nichts angefasst.
    expect(await send(Buffer.alloc(10), limits.audioBytes + 1)).toMatchObject({ ok: false, status: 413 });
    expect(await send(wav, 0)).toMatchObject({ ok: false, status: 400, code: "empty" });
    expect(unsharedOf(refusedOne.id)).toEqual(rests);
    expect(readdirSync(mediaDir()).sort()).toEqual(filesBefore);

    // Erst am Inhalt gescheitert (kein erlaubtes Format): Der Platz für die neue Aufnahme war da
    // schon geschaffen – die älteste der fünf ist gewichen, genau wie bei einem Upload, der gelingt.
    expect(await send(Buffer.from("das ist gar keine Aufnahme, nur Text ".repeat(10)), null)).toMatchObject({ ok: false, status: 415, code: "unsupported-type" });
    expect(unsharedOf(refusedOne.id)).toEqual(rests.slice(1));
    expect(filesOf(rests[0]!)).toEqual([]);

    // Weitere Ablehnungen nehmen nichts mehr: Vier Reste lassen Platz für eine fünfte.
    expect(await send(Buffer.from("noch einmal nur Text ".repeat(10)), null)).toMatchObject({ ok: false, status: 415 });
    expect(await send(wav, wav.length + 50)).toMatchObject({ ok: false, status: 400, code: "incomplete" });
    expect(unsharedOf(refusedOne.id)).toEqual(rests.slice(1));

    // Von den abgelehnten Uploads selbst bleibt nichts: keine Zeile, keine Datei, nichts Unfertiges.
    expect(db.select().from(schema.media).all().length).toBe(rowsBefore - 1);
    expect(readdirSync(mediaDir()).sort()).toEqual(filesBefore.filter((name) => !name.startsWith(rests[0]!)));
    // Geteiltes bleibt in jedem Fall.
    expect(filesOf(shared)).toEqual([`${shared}.m4a`]);
  });

  it("teilt jemand einen Rest, während eine weitere Aufnahme ankommt, bleibt er – oder das Teilen sagt klar, dass er fort ist", async () => {
    const now = Date.now();
    const sharer = makeUser("teilerin");
    // Sieben Reste: Der Upload lässt die drei ältesten weichen, die jüngste davon (…3) sofort, die
    // beiden anderen erst, nachdem deren Dateien gelöscht sind. Dazwischen kommt das Teilen an.
    const seven = [1, 2, 3, 4, 5, 6, 7].map((n) => leftover(sharer.id, `teilen0000000${n}`, now - (20 - n) * MINUTE));
    const pending = receiveUpload({ ownerId: sharer.id, kind: "audio", body: streamOf(wav), declaredLength: wav.length });
    const inTime = [seven[1]!, seven[0]!].map((mediaId) => ({ mediaId, result: createThinkle({ authorId: sharer.id, kind: "audio", body: `Gerade noch geteilt: ${mediaId}`, mediaId }) }));
    const tooLate = createThinkle({ authorId: sharer.id, kind: "audio", body: "Zu spät geteilt", mediaId: seven[2]! });
    expect(await pending).toMatchObject({ ok: true });
    await whenMediaIdle();

    for (const { mediaId, result } of inTime) {
      expect(result).toMatchObject({ ok: true });
      expect(result.ok && db.select().from(schema.posts).where(eq(schema.posts.id, result.id)).get()?.mediaId).toBe(mediaId);
      expect(filesOf(mediaId)).toEqual([`${mediaId}.m4a`]);
    }
    // Nie ein Beitrag ohne Aufnahme: Was schon verworfen ist, lässt sich nicht mehr teilen.
    expect(tooLate).toMatchObject({ ok: false, error: "Die Aufnahme wurde nicht gefunden. Nimm sie bitte noch einmal auf." });
    expect(filesOf(seven[2]!)).toEqual([]);
    expect(unsharedOf(sharer.id).length).toBeLessThanOrEqual(MAX_UNSHARED_MEDIA);
  });

  it("hinterlässt auch nach zweimal zwanzig gleichzeitigen Uploads keine Datei ohne Zeile", async () => {
    const tabs = makeUser("vieletabs");
    const filesBefore = new Set(readdirSync(mediaDir()));
    for (let round = 0; round < 2; round++) {
      const outcomes = await Promise.all(Array.from({ length: 20 }, () => receiveUpload({ ownerId: tabs.id, kind: "audio", body: streamOf(wav), declaredLength: wav.length })));
      expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
      await whenMediaIdle();
      expect(unsharedOf(tabs.id).length).toBeLessThanOrEqual(MAX_UNSHARED_MEDIA);
    }
    const ids = db.select({ id: schema.media.id }).from(schema.media).all().map((row) => row.id);
    expect(readdirSync(mediaDir()).filter((name) => !filesBefore.has(name) && !ids.some((id) => name.startsWith(id)))).toEqual([]);
  });

  it("verwirft Überzähliges auch bei Randwerten richtig und rührt fremde Konten nicht an", async () => {
    const now = Date.now();
    const edge = makeUser("randwerte");
    const bystander = makeUser("unbeteiligte");
    const mine = [1, 2, 3].map((n) => leftover(edge.id, `rand000000000${n}`, now - (20 - n) * MINUTE));
    const theirs = [1, 2].map((n) => leftover(bystander.id, `unbet00000000${n}`, now - (20 - n) * MINUTE));
    expect(await discardSurplusMedia(edge.id, 5)).toBe(0);
    expect(await discardSurplusMedia(edge.id, 3, "gibtesnicht")).toBe(0);
    // Eine negative Zahl gilt wie null: Nur was ausdrücklich bleiben soll, bleibt.
    expect(await discardSurplusMedia(edge.id, -1, mine[2])).toBe(2);
    expect(unsharedOf(edge.id)).toEqual([mine[2]]);
    expect(await discardSurplusMedia(edge.id, 0)).toBe(1);
    expect(unsharedOf(edge.id)).toEqual([]);
    expect(unsharedOf(bystander.id)).toEqual(theirs);
  });

  it("lässt mehrmals hintereinander neu aufnehmen: die jüngste Aufnahme bleibt immer", async () => {
    const speaker = makeUser("sprecherin");
    const ids: string[] = [];
    for (let round = 0; round < 8; round++) {
      const id = await upload(speaker.id);
      ids.push(id);
      const now = unsharedOf(speaker.id);
      expect(now.length).toBeLessThanOrEqual(MAX_UNSHARED_MEDIA);
      expect(now).toContain(id);
    }
    expect(unsharedOf(speaker.id).sort()).toEqual(ids.slice(-MAX_UNSHARED_MEDIA).sort());
  });

  it("hält die Grenze auch bei gleichzeitigen Uploads", async () => {
    const hasty = makeUser("eilige");
    const outcomes = await Promise.all(
      Array.from({ length: 9 }, () => receiveUpload({ ownerId: hasty.id, kind: "audio", body: streamOf(wav), declaredLength: wav.length })),
    );
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
    await whenMediaIdle();
    expect(unsharedOf(hasty.id).length).toBeLessThanOrEqual(MAX_UNSHARED_MEDIA);
    expect(readdirSync(mediaDir()).filter((name) => name.endsWith(".part"))).toEqual([]);
  });
});

describe("Aufräumen nimmt nichts, was noch gebraucht wird", () => {
  const HOUR = 60 * 60 * 1000;

  function oldRecording(ownerId: string, id: string, createdAt: number): string {
    writeFileSync(mediaPath(`${id}.m4a`), "ton");
    db.insert(schema.media).values({ id, ownerId, kind: "audio", mime: "audio/mp4", sizeBytes: 3, durationMs: 1000, storageKey: `${id}.m4a`, status: "ready", createdAt }).run();
    return id;
  }
  const rowOf = (id: string) => db.select().from(schema.media).where(eq(schema.media.id, id)).get();
  /** Eine Datei im Ordner der Aufnahmen, zuletzt geändert vor `ageMs`. */
  function fileAged(name: string, ageMs: number, now: number): string {
    const file = path.join(mediaDir(), name);
    writeFileSync(file, "rest");
    utimesSync(file, new Date(now - ageMs), new Date(now - ageMs));
    return file;
  }

  it("lässt eine alte Aufnahme stehen, die geteilt wird, während der Lauf schon unterwegs ist", async () => {
    const late = makeUser("spaetteilerin");
    const now = Date.now();
    // Zwei alte, nie geteilte Aufnahmen. Der Lauf liest beide, löscht die erste – und während er
    // deren Dateien entfernt, teilt das Mitglied die zweite.
    const first = oldRecording(late.id, "wettlauf000001", now - 26 * HOUR);
    const second = oldRecording(late.id, "wettlauf000002", now - 25 * HOUR);

    const sweep = sweepAbandonedMedia(now);
    const shared = createThinkle({ authorId: late.id, kind: "audio", body: "Gerade noch geteilt", mediaId: second });
    expect(shared).toMatchObject({ ok: true });
    const result = await sweep;

    expect(rowOf(first)).toBeUndefined();
    expect(filesOf(first)).toEqual([]);
    expect(rowOf(second)).toBeDefined();
    expect(filesOf(second)).toEqual([`${second}.m4a`]);
    expect(shared.ok && db.select().from(schema.posts).where(eq(schema.posts.id, shared.id)).get()?.mediaId).toBe(second);
    // Gezählt wird, was wirklich gelöscht wurde.
    expect(result.removed).toBe(1);
  });

  it("entfernt Dateien ohne Zeile nach einer Stunde – und nur solche, die unsere Namen tragen", async () => {
    const keeper = makeUser("behalterin");
    const now = Date.now();
    // Reste einer Aufnahme, deren Zeile es nicht mehr gibt: abspielbare Datei, Standbild, Hochgeladenes.
    const orphans = [fileAged("waise000000001.m4a", 2 * HOUR, now), fileAged("waise000000002.mp4", 2 * HOUR, now), fileAged("waise000000002p.jpg", 2 * HOUR, now), fileAged("waise000000003raw.webm", 2 * HOUR, now)];
    // Jünger als eine Stunde: Vielleicht entsteht die Zeile gerade erst.
    const young = fileAged("waise000000004.m4a", 30 * 60 * 1000, now);
    // Dateien mit Zeile bleiben, so alt sie sind – auch wenn die Kennung auf „raw“ oder „p“ endet.
    const kept = ["behalten000001", "behalten00raw", "behalten0000p"].map((id) => oldRecording(keeper.id, id, now - 2 * HOUR));
    for (const id of kept) utimesSync(mediaPath(`${id}.m4a`), new Date(now - 30 * 24 * HOUR), new Date(now - 30 * 24 * HOUR));
    const poster = fileAged("behalten000001p.jpg", 30 * 24 * HOUR, now);
    const original = fileAged("behalten000001raw.webm", 30 * 24 * HOUR, now);
    // Was nicht nach unseren Namen aussieht, fasst das Aufräumen nicht an.
    const foreign = [fileAged("LIESMICH.txt", 30 * 24 * HOUR, now), fileAged("notiz.txt", 30 * 24 * HOUR, now), fileAged(".versteckt", 30 * 24 * HOUR, now)];

    const result = await sweepAbandonedMedia(now);

    expect(result.orphansRemoved).toBe(orphans.length);
    for (const file of orphans) expect(existsSync(file), file).toBe(false);
    for (const file of [young, poster, original, ...foreign, ...kept.map((id) => mediaPath(`${id}.m4a`))]) expect(existsSync(file), file).toBe(true);
    for (const id of kept) expect(rowOf(id)).toBeDefined();
    for (const file of [young, poster, original, ...foreign]) await rm(file, { force: true });
  });
});

describe.runIf(hasFfmpeg)("Verwerfen genau beim Fertigwerden", FFMPEG_TIME, () => {
  afterAll(() => {
    beforeRename.current = null;
  });

  it("lässt keine fertige Datei ohne Zeile zurück", async () => {
    const unlucky = makeUser("pechvogel");
    const file = await makeSampleFile(dir, "video", { seconds: 1, format: "webm" });
    const discarded: string[] = [];
    // Das Verwerfen kommt an, nachdem die Umwandlung zuletzt nach der Zeile gesehen hat und bevor
    // sie die fertige Datei an ihren Platz schiebt („Neu aufnehmen“, ein weiterer Upload des Kontos).
    beforeRename.current = async (from, to) => {
      const id = /([a-z0-9]{8,40})out\.part$/.exec(from)?.[1];
      if (!id || !to.endsWith(`${id}.mp4`)) return;
      const outcome = await discardOwnMedia(id, unlucky.id);
      discarded.push(`${id}:${outcome.ok}`);
    };
    const { outcome } = await uploadFile(unlucky.id, "video", file);
    beforeRename.current = null;

    expect(outcome.ok).toBe(true);
    const id = outcome.ok ? outcome.media.id : "";
    expect(discarded).toEqual([`${id}:true`]);
    expect(db.select().from(schema.media).where(eq(schema.media.id, id)).get()).toBeUndefined();
    expect(filesOf(id)).toEqual([]);
  });
});

describe.runIf(hasFfmpeg)("Aufräumen, Neustart und Teilen", FFMPEG_TIME, () => {
  it("verwirft eigene, ungeteilte Aufnahmen – fremde und geteilte nicht", async () => {
    const other = makeUser("fremde");
    const recording = await createReadyMedia(owner.id, "audio", { seconds: 1 });
    expect(await discardOwnMedia(recording.id, other.id)).toMatchObject({ ok: false, status: 404 });
    expect(await discardOwnMedia(recording.id, owner.id)).toEqual({ ok: true });
    expect(filesOf(recording.id)).toEqual([]);
    expect(db.select().from(schema.media).where(eq(schema.media.id, recording.id)).get()).toBeUndefined();

    const shared = await createReadyMedia(owner.id, "audio", { seconds: 1 });
    expect(createThinkle({ authorId: owner.id, kind: "audio", body: "Über das Zögern", mediaId: shared.id })).toMatchObject({ ok: true });
    expect(await discardOwnMedia(shared.id, owner.id)).toMatchObject({ ok: false, status: 409, code: "in-use" });
    expect(existsSync(mediaPath(shared.storageKey))).toBe(true);
  });

  it("teilt nur fertige Aufnahmen", async () => {
    const recording = await createReadyMedia(owner.id, "audio", { seconds: 1 });
    for (const status of ["uploaded", "processing", "failed"] as const) {
      db.update(schema.media).set({ status }).where(eq(schema.media.id, recording.id)).run();
      expect(createThinkle({ authorId: owner.id, kind: "audio", body: "Noch nicht bereit", mediaId: recording.id })).toMatchObject({ ok: false });
    }
    db.update(schema.media).set({ status: "ready" }).where(eq(schema.media.id, recording.id)).run();
    expect(createThinkle({ authorId: owner.id, kind: "audio", body: "Jetzt bereit", mediaId: recording.id })).toMatchObject({ ok: true });
  });

  it("löscht nach 24 Stunden, was nie geteilt wurde", async () => {
    const abandoned = await createReadyMedia(owner.id, "video", { seconds: 1 });
    const fresh = await createReadyMedia(owner.id, "audio", { seconds: 1 });
    const shared = await createReadyMedia(owner.id, "audio", { seconds: 1 });
    expect(createThinkle({ authorId: owner.id, kind: "audio", body: "Bleibt", mediaId: shared.id })).toMatchObject({ ok: true });
    const longAgo = Date.now() - 25 * 60 * 60 * 1000;
    db.update(schema.media).set({ createdAt: longAgo }).where(eq(schema.media.id, abandoned.id)).run();
    db.update(schema.media).set({ createdAt: longAgo }).where(eq(schema.media.id, shared.id)).run();

    const stray = path.join(mediaDir(), "abcdefgh12345678up.part");
    writeFileSync(stray, "rest");
    utimesSync(stray, new Date(longAgo), new Date(longAgo));

    const result = await sweepAbandonedMedia();
    expect(result.removed).toBeGreaterThanOrEqual(1);
    expect(result.partsRemoved).toBe(1);
    expect(filesOf(abandoned.id)).toEqual([]);
    expect(db.select().from(schema.media).where(eq(schema.media.id, abandoned.id)).get()).toBeUndefined();
    expect(existsSync(mediaPath(fresh.storageKey))).toBe(true);
    expect(existsSync(mediaPath(shared.storageKey))).toBe(true);
    expect(existsSync(stray)).toBe(false);
  });

  it("nimmt nach einem Neustart liegengebliebene Aufnahmen wieder auf", async () => {
    // So sieht eine Aufnahme aus, die ein Neustart mitten in der Arbeit erwischt hat.
    const file = await makeSampleFile(dir, "audio", { seconds: 1, format: "webm" });
    const make = (id: string, createdAt: number, withFile: boolean) => {
      const storageKey = `${id}raw.webm`;
      if (withFile) writeFileSync(mediaPath(storageKey), readFileSync(file));
      db.insert(schema.media)
        .values({ id, ownerId: owner.id, kind: "audio", mime: "audio/webm", sizeBytes: 1, storageKey, status: "processing", createdAt })
        .run();
    };
    make("neustartjung01", Date.now() - 60_000, true);
    make("neustartalt001", Date.now() - 3 * 60 * 60 * 1000, true);
    make("neustartleer01", Date.now() - 60_000, false);

    expect(recoverInterruptedMedia()).toEqual({ requeued: 1, failed: 2 });
    await whenMediaIdle();
    const status = (id: string) => db.select().from(schema.media).where(eq(schema.media.id, id)).get()?.status;
    expect(status("neustartjung01")).toBe("ready");
    expect(status("neustartalt001")).toBe("failed");
    expect(status("neustartleer01")).toBe("failed");
    expect(filesOf("neustartalt001")).toEqual([]);
    expect(filesOf("neustartjung01")).toEqual(["neustartjung01.m4a"]);
  });
});
