import "server-only";

import { existsSync } from "node:fs";
import { readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";

import { and, eq, inArray, isNull, lt, notExists, sql } from "drizzle-orm";

import { db, schema } from "@/db";
import { type MediaKind, tooLongMessage } from "@/lib/media/rules";
import { maintainSoon } from "@/server/maintenance";

import { FfmpegError, ffmpegAvailable, MediaRejectedError, type RejectionCode } from "./ffmpeg";
import { mediaDir, mediaPath, removeMediaFiles } from "./files";
import { partKey, playableKey, posterKey, recordingIdsOf } from "./keys";
import { processFile } from "./process";
import { containerFromMime } from "./sniff";

const { media, posts } = schema;

/**
 * Warteschlange für das Umwandeln – im Serverprozess selbst, höchstens zwei Aufnahmen zugleich.
 * Ein einzelner Server braucht dafür keinen eigenen Dienst: der Stand jeder Aufnahme steht in der
 * Datenbank (uploaded → processing → ready | failed), und nach einem Neustart nimmt
 * `ensureMediaWorker()` liegengebliebene Aufnahmen wieder auf.
 */
export type FailureCode = RejectionCode | "timeout" | "unavailable" | "internal";

type State = {
  waiting: string[];
  active: Set<string>;
  /** Grund des Scheiterns je Aufnahme – nur im Arbeitsspeicher, für die Meldung an den Menschen */
  failures: Map<string, FailureCode>;
  idleWaiters: Array<() => void>;
  recovered: boolean;
  lastSweepAt: number;
};

const CONCURRENCY = 2;
const HOUR = 60 * 60 * 1000;
/** Nie geteilte Aufnahmen werden nach dieser Zeit gelöscht. */
export const ABANDONED_AFTER_MS = 24 * HOUR;
/** Nach einem Neustart: jüngere Aufnahmen werden noch einmal versucht, ältere gelten als gescheitert. */
const RETRY_WINDOW_MS = HOUR;
const SWEEP_EVERY_MS = 10 * 60 * 1000;

const globalStore = globalThis as typeof globalThis & { __thinkleMediaQueue?: State };
const state: State = (globalStore.__thinkleMediaQueue ??= {
  waiting: [],
  active: new Set(),
  failures: new Map(),
  idleWaiters: [],
  recovered: false,
  lastSweepAt: 0,
});

/** Warum die Aufnahme scheiterte, falls dieser Serverprozess es noch weiß. */
export function failureCodeOf(id: string): FailureCode | null {
  return state.failures.get(id) ?? null;
}

function rememberFailure(id: string, code: FailureCode) {
  if (state.failures.size > 2000) {
    const oldest = state.failures.keys().next().value;
    if (oldest !== undefined) state.failures.delete(oldest);
  }
  state.failures.set(id, code);
}

/** Meldung für die Person, der die Aufnahme gehört: was war, und was sie tun kann. */
export function failureMessage(kind: MediaKind, code: FailureCode | null): string {
  switch (code) {
    case "too-long":
      return tooLongMessage(kind);
    case "no-audio":
      return "In der Datei ist kein Ton. Nimm die Thinkle bitte noch einmal auf.";
    case "no-video":
      return "In der Datei ist kein Bild. Nimm das Video bitte noch einmal auf oder teile es als Audio.";
    case "frame-too-large":
      return "Das Video ist zu hoch aufgelöst. Nimm es bitte hier auf oder wähle eine Fassung bis 4K.";
    case "unreadable":
      return "Die Datei ließ sich nicht lesen – vielleicht ist sie beschädigt. Nimm die Thinkle bitte noch einmal auf.";
    case "unavailable":
      return "Aufnahmen können gerade nicht verarbeitet werden. Versuch es bitte später noch einmal.";
    default:
      return "Die Aufnahme konnte nicht verarbeitet werden. Nimm sie bitte noch einmal auf.";
  }
}

/* ─────────────────────────────── Eine Aufnahme verarbeiten ─────────────────────────────── */

function markFailed(id: string, code: FailureCode) {
  rememberFailure(id, code);
  db.update(media).set({ status: "failed" }).where(eq(media.id, id)).run();
}

async function processRecording(id: string): Promise<void> {
  const row = db.select().from(media).where(eq(media.id, id)).get();
  if (!row || (row.status !== "uploaded" && row.status !== "processing")) return;

  const container = containerFromMime(row.mime);
  const originalFile = mediaPath(row.storageKey);
  const output = mediaPath(partKey(id, "out"));
  const poster = mediaPath(partKey(id, "pic"));
  const cleanup = () => Promise.all([rm(originalFile, { force: true }), rm(output, { force: true }), rm(poster, { force: true })]);

  if (!container || !existsSync(originalFile)) {
    markFailed(id, "internal");
    await cleanup();
    return;
  }
  if (!(await ffmpegAvailable())) {
    console.error("[media] ffmpeg oder ffprobe fehlt oder kann kein H.264/AAC/JPEG: Aufnahmen lassen sich nicht verarbeiten.");
    markFailed(id, "unavailable");
    await cleanup();
    return;
  }

  db.update(media).set({ status: "processing" }).where(eq(media.id, id)).run();

  try {
    const processed = await processFile({ kind: row.kind, input: originalFile, container, output, poster });

    // Wurde die Aufnahme inzwischen verworfen (neu aufgenommen, Konto gelöscht)? Dann bleibt nichts liegen.
    const still = db.select({ id: media.id }).from(media).where(eq(media.id, id)).get();
    if (!still) {
      await cleanup();
      return;
    }

    const finalKey = playableKey(id, row.kind);
    const finalPoster = processed.hasPoster ? posterKey(id) : null;
    await rename(output, mediaPath(finalKey));
    if (finalPoster) await rename(poster, mediaPath(finalPoster));

    const saved = db
      .update(media)
      .set({
        status: "ready",
        mime: processed.mime,
        sizeBytes: processed.sizeBytes,
        durationMs: processed.durationMs,
        width: processed.width,
        height: processed.height,
        peaks: processed.peaks,
        storageKey: finalKey,
        posterKey: finalPoster,
      })
      .where(eq(media.id, id))
      .run().changes;
    if (saved === 0) {
      // Verworfen genau während des Umbenennens: Die Zeile ist weg, und wer sie löschte, kannte die
      // fertigen Dateien noch nicht. Ohne Zeile fände sie später niemand mehr.
      await removeMediaFiles([finalKey, finalPoster]);
      await cleanup();
      return;
    }
    state.failures.delete(id);
    await rm(originalFile, { force: true });
  } catch (error) {
    if (error instanceof MediaRejectedError) {
      markFailed(id, error.code);
    } else if (error instanceof FfmpegError) {
      console.warn(`[media] Verarbeitung von ${id} gescheitert: ${error.message} ${error.stderr.slice(0, 300)}`);
      markFailed(id, error.reason === "timeout" ? "timeout" : "internal");
    } else {
      console.error(`[media] Verarbeitung von ${id} gescheitert`, error);
      markFailed(id, "internal");
    }
    await cleanup();
  }
}

/* ─────────────────────────────── Warteschlange ─────────────────────────────── */

function pump() {
  while (state.active.size < CONCURRENCY && state.waiting.length > 0) {
    const id = state.waiting.shift();
    if (id === undefined || state.active.has(id)) continue;
    state.active.add(id);
    void processRecording(id)
      .catch((error: unknown) => {
        // processRecording hält Fehler selbst fest; hier landet nur Unerwartetes (z. B. die Datenbank).
        console.error(`[media] Auftrag ${id} abgebrochen`, error);
      })
      .finally(() => {
        state.active.delete(id);
        pump();
        if (state.active.size === 0 && state.waiting.length === 0) {
          for (const resolve of state.idleWaiters.splice(0)) resolve();
        }
      });
  }
}

/** Stellt eine hochgeladene Aufnahme zum Umwandeln an. Kehrt sofort zurück. */
export function enqueueProcessing(id: string): void {
  if (state.active.has(id) || state.waiting.includes(id)) return;
  state.waiting.push(id);
  pump();
}

/** Wartet, bis nichts mehr läuft und nichts mehr ansteht – für Tests und Skripte. */
export function whenMediaIdle(): Promise<void> {
  if (state.active.size === 0 && state.waiting.length === 0) return Promise.resolve();
  return new Promise((resolve) => state.idleWaiters.push(resolve));
}

/* ─────────────────────────────── Nach einem Neustart ─────────────────────────────── */

/**
 * Nimmt Aufnahmen wieder auf, die ein Neustart mitten in der Arbeit erwischt hat: jüngere werden
 * noch einmal versucht, ältere (und solche ohne Datei) gelten als gescheitert. Gibt zurück, was
 * geschah. Unabhängig davon, ob in diesem Prozess schon einmal aufgeräumt wurde.
 */
export function recoverInterruptedMedia(now = Date.now()): { requeued: number; failed: number } {
  const stuck = db
    .select({ id: media.id, storageKey: media.storageKey, createdAt: media.createdAt })
    .from(media)
    .where(inArray(media.status, ["uploaded", "processing"]))
    .all();

  let requeued = 0;
  let failed = 0;
  for (const row of stuck) {
    if (state.active.has(row.id) || state.waiting.includes(row.id)) continue;
    let hasFile = false;
    try {
      hasFile = existsSync(mediaPath(row.storageKey));
    } catch {
      hasFile = false;
    }
    if (hasFile && now - row.createdAt < RETRY_WINDOW_MS) {
      db.update(media).set({ status: "uploaded" }).where(eq(media.id, row.id)).run();
      enqueueProcessing(row.id);
      requeued += 1;
    } else {
      markFailed(row.id, "internal");
      void removeMediaFiles([row.storageKey, partKey(row.id, "out"), partKey(row.id, "pic")]);
      failed += 1;
    }
  }
  return { requeued, failed };
}

/**
 * Einmal je Serverprozess: liegengebliebene Aufnahmen aufnehmen. Wird von jeder Route für
 * Aufnahmen zuerst aufgerufen und kostet danach fast nichts mehr – nur den Blick auf die Uhr, ob
 * die stündliche Hausarbeit fällig ist (nie geteilte Aufnahmen löschen, siehe `@/server/maintenance`).
 */
export function ensureMediaWorker(): void {
  maintainSoon();
  if (state.recovered) return;
  state.recovered = true;
  try {
    const result = recoverInterruptedMedia();
    if (result.requeued > 0 || result.failed > 0) {
      console.info(`[media] Nach dem Start: ${result.requeued} Aufnahmen erneut angestellt, ${result.failed} als gescheitert vermerkt.`);
    }
  } catch (error) {
    state.recovered = false;
    console.error("[media] Aufnahmen konnten nach dem Start nicht geprüft werden", error);
  }
}

/* ─────────────────────────────── Aufräumen ─────────────────────────────── */

/**
 * Löscht Aufnahmen, die nie zu einem Beitrag wurden und älter als 24 Stunden sind, samt Dateien –
 * außerdem, was seit über einer Stunde im Ordner herumliegt und zu nichts gehört: unfertige Dateien
 * und fertige, zu denen es keine Zeile (mehr) gibt.
 */
export async function sweepAbandonedMedia(now = Date.now()): Promise<{ removed: number; partsRemoved: number; orphansRemoved: number }> {
  const abandoned = db
    .select({ id: media.id, storageKey: media.storageKey, posterKey: media.posterKey })
    .from(media)
    .leftJoin(posts, eq(posts.mediaId, media.id))
    .where(and(isNull(posts.id), lt(media.createdAt, now - ABANDONED_AFTER_MS)))
    .all()
    .filter((row) => !state.active.has(row.id) && !state.waiting.includes(row.id));

  let removed = 0;
  for (const row of abandoned) {
    // Seit die Liste gelesen wurde, sind Dateien gelöscht worden (await) – inzwischen kann jemand
    // genau diese Aufnahme geteilt haben. Gelöscht wird deshalb nur, was in diesem Augenblick noch
    // zu keinem Beitrag gehört; sonst stünde der Beitrag ohne Aufnahme da.
    const unshared = notExists(db.select({ one: sql`1` }).from(posts).where(eq(posts.mediaId, media.id)));
    if (db.delete(media).where(and(eq(media.id, row.id), unshared)).run().changes === 0) continue;
    removed += 1;
    state.failures.delete(row.id);
    await removeMediaFiles([row.storageKey, row.posterKey, partKey(row.id, "up"), partKey(row.id, "out"), partKey(row.id, "pic")]);
  }

  let partsRemoved = 0;
  let orphansRemoved = 0;
  // Dateien, aber keine einzige Aufnahme in der Datenbank: Das sieht nach einer vertauschten oder
  // frisch angelegten Datenbank aus, nicht nach Resten. Dann bleibt liegen, was fertig ist.
  const sweepOrphans = db.select({ id: media.id }).from(media).limit(1).get() !== undefined;
  const dir = mediaDir();
  for (const entry of await readdir(dir).catch(() => [] as string[])) {
    const unfinished = entry.endsWith(".part");
    // Nur Namen, die wir selbst vergeben: Alles andere im Ordner bleibt unberührt.
    const candidates = unfinished || !sweepOrphans ? [] : recordingIdsOf(entry);
    if (!unfinished && candidates.length === 0) continue;
    const file = path.join(dir, entry);
    const info = await stat(file).catch(() => null);
    // Jünger als eine Stunde: Die Umwandlung läuft vielleicht noch, oder die Zeile entsteht gerade.
    if (!info || !info.isFile() || now - info.mtimeMs <= HOUR) continue;
    if (unfinished) {
      await rm(file, { force: true });
      partsRemoved += 1;
    } else if (!db.select({ id: media.id }).from(media).where(inArray(media.id, candidates)).get()) {
      // Eine fertige Datei ohne Zeile – etwa wenn der Server zwischen dem Löschen der Zeile und dem
      // der Dateien beendet wurde. Niemand kann sie mehr abrufen, und niemand räumte sie sonst weg.
      await rm(file, { force: true });
      orphansRemoved += 1;
    }
  }
  return { removed, partsRemoved, orphansRemoved };
}

/** Räumt höchstens alle zehn Minuten auf, ohne die laufende Anfrage aufzuhalten. */
export function sweepAbandonedMediaSoon(now = Date.now()): void {
  if (now - state.lastSweepAt < SWEEP_EVERY_MS) return;
  state.lastSweepAt = now;
  void sweepAbandonedMedia(now).catch((error: unknown) => console.error("[media] Aufräumen gescheitert", error));
}
