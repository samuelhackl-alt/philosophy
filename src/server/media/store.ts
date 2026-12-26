import "server-only";

import { createWriteStream } from "node:fs";
import { rename, rm, statfs } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { db, schema } from "@/db";
import type { Media } from "@/db/schema";
import { newId } from "@/lib/ids";
import type { MediaErrorCode, MediaStatusResponse } from "@/lib/media/api";
import { cleanPeaks } from "@/lib/media/peaks";
import { maxBytes, maxBytesText, type MediaKind } from "@/lib/media/rules";

import { mediaDir, mediaPath, removeMediaFiles } from "./files";
import { originalKey, partKey } from "./keys";
import { enqueueProcessing, failureCodeOf, failureMessage } from "./queue";
import { containerAllowedFor, SNIFF_BYTES, sniffMedia, uploadedMime, type MediaContainer } from "./sniff";

const { media, posts } = schema;

/* ─────────────────────────────── Stand einer Aufnahme ─────────────────────────────── */

/** Die Form, in der die Oberfläche eine eigene Aufnahme sieht (MediaView + Fehlermeldung). */
export function toMediaStatus(row: Media): MediaStatusResponse {
  return {
    id: row.id,
    kind: row.kind,
    durationMs: row.durationMs,
    width: row.width,
    height: row.height,
    peaks: cleanPeaks(row.peaks),
    hasPoster: Boolean(row.posterKey),
    status: row.status,
    error: row.status === "failed" ? failureMessage(row.kind, failureCodeOf(row.id)) : null,
  };
}

/** Eine Aufnahme, aber nur für die Person, der sie gehört. */
export function getOwnMedia(id: string, ownerId: string): Media | null {
  const row = db.select().from(media).where(eq(media.id, id)).get();
  return row && row.ownerId === ownerId ? row : null;
}

/* ─────────────────────────────── Hochladen ─────────────────────────────── */

export type UploadFailure = { ok: false; status: number; code: MediaErrorCode; error: string };
export type UploadOutcome = { ok: true; media: MediaStatusResponse } | UploadFailure;

const refuse = (status: number, code: MediaErrorCode, error: string): UploadFailure => ({ ok: false, status, code, error });

export function tooLarge(kind: MediaKind): UploadFailure {
  return refuse(413, "too-large", `Die Datei ist zu groß. ${kind === "video" ? "Ein Video" : "Eine Audio-Aufnahme"} darf höchstens ${maxBytesText(kind)} haben.`);
}

const UNSUPPORTED = refuse(
  415,
  "unsupported-type",
  "Dieses Dateiformat können wir nicht verarbeiten. Nimm die Thinkle hier auf oder wähle eine MP4-, M4A-, MP3-, WAV- oder WebM-Datei.",
);
const UNSUPPORTED_VIDEO = refuse(415, "unsupported-type", "Als Video können wir nur MP4-, MOV- und WebM-Dateien verarbeiten. Nimm das Video hier auf oder wähle eine solche Datei.");

class UploadRefused extends Error {
  constructor(readonly failure: UploadFailure) {
    super(failure.code);
  }
}

/** Mindestens so viel Platz muss nach dem Upload noch frei sein. */
const DISK_RESERVE_BYTES = 256 * 1024 * 1024;

/**
 * So viele nie geteilte Aufnahmen bleiben je Konto höchstens liegen. Ohne diese Grenze könnte ein
 * einzelnes Konto den Speicher füllen – dann nähme der Server von niemandem mehr Aufnahmen an.
 */
export const MAX_UNSHARED_MEDIA = 5;

export type UploadInput = {
  ownerId: string;
  kind: MediaKind;
  body: ReadableStream<Uint8Array> | null;
  /** Länge laut `X-Upload-Length` (oder `Content-Length`), falls genannt: dann muss sie genau stimmen */
  declaredLength: number | null;
  signal?: AbortSignal;
};

/**
 * Nimmt eine Aufnahme an: schreibt den Körper der Anfrage Stück für Stück auf die Platte (nie in
 * den Arbeitsspeicher), bricht ab, sobald die Grenze überschritten ist, prüft am Dateianfang das
 * Format, speichert unter einem selbst erzeugten Namen und stellt die Aufnahme zum Umwandeln an.
 */
export async function receiveUpload({ ownerId, kind, body, declaredLength, signal }: UploadInput): Promise<UploadOutcome> {
  const limit = maxBytes(kind);
  if (declaredLength !== null && declaredLength > limit) return tooLarge(kind);
  if (!body || declaredLength === 0) return refuse(400, "empty", "Die Aufnahme ist leer. Nimm sie bitte noch einmal auf.");

  // Zuerst Platz schaffen: ältere Reste dieses Kontos weichen, bevor die neue Aufnahme ankommt.
  await discardSurplusMedia(ownerId, MAX_UNSHARED_MEDIA - 1);

  const dir = mediaDir();
  try {
    const disk = await statfs(dir);
    if (disk.bavail * disk.bsize < limit + DISK_RESERVE_BYTES) {
      console.error("[media] Zu wenig freier Speicherplatz für neue Aufnahmen.");
      return refuse(507, "storage", "Der Speicher für Aufnahmen ist gerade voll. Versuch es bitte später noch einmal.");
    }
  } catch {
    /* statfs gibt es nicht überall; ein volles Laufwerk fällt dann beim Schreiben auf */
  }

  const id = newId();
  const partFile = mediaPath(partKey(id, "up"));
  let size = 0;
  let container: MediaContainer | null = null;

  const inspect = (head: Uint8Array) => {
    container = sniffMedia(head);
    if (!container) throw new UploadRefused(UNSUPPORTED);
    if (!containerAllowedFor(kind, container)) throw new UploadRefused(UNSUPPORTED_VIDEO);
  };

  const source = Readable.fromWeb(body as unknown as NodeReadableStream<Uint8Array>);

  /** Zählt mit, hält die ersten Bytes zur Prüfung zurück und reicht erst danach weiter. */
  async function* guarded(): AsyncGenerator<Uint8Array> {
    let held: Uint8Array[] = [];
    let heldSize = 0;
    let inspected = false;
    for await (const chunk of source as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > limit) throw new UploadRefused(tooLarge(kind));
      if (inspected) {
        yield chunk;
        continue;
      }
      held.push(chunk);
      heldSize += chunk.byteLength;
      if (heldSize >= SNIFF_BYTES) {
        inspect(Buffer.concat(held, heldSize).subarray(0, SNIFF_BYTES));
        inspected = true;
        for (const part of held) yield part;
        held = [];
      }
    }
    if (size === 0) throw new UploadRefused(refuse(400, "empty", "Die Aufnahme ist leer. Nimm sie bitte noch einmal auf."));
    if (!inspected) {
      inspect(Buffer.concat(held, heldSize));
      for (const part of held) yield part;
    }
  }

  try {
    // „wx“: nie etwas überschreiben. Nur der Server selbst darf die Datei lesen.
    await pipeline(guarded(), createWriteStream(partFile, { flags: "wx", mode: 0o600, highWaterMark: 1024 * 1024 }), { signal });

    // Weniger (oder mehr) als angekündigt: unterwegs wurde etwas abgeschnitten. Nie speichern.
    if (declaredLength !== null && size !== declaredLength) {
      throw new UploadRefused(refuse(400, "incomplete", "Die Aufnahme ist unvollständig angekommen. Versuch es bitte noch einmal."));
    }
    const detected = container as MediaContainer | null;
    if (!detected) throw new UploadRefused(UNSUPPORTED);

    const storageKey = originalKey(id, detected);
    await rename(partFile, mediaPath(storageKey));

    const row = {
      id,
      ownerId,
      kind,
      mime: uploadedMime(kind, detected),
      sizeBytes: size,
      durationMs: 0,
      width: null,
      height: null,
      storageKey,
      posterKey: null,
      peaks: null,
      status: "uploaded" as const,
      createdAt: Date.now(),
    };
    try {
      db.insert(media).values(row).run();
    } catch (error) {
      await rm(mediaPath(storageKey), { force: true });
      throw error;
    }
    enqueueProcessing(id);
    // Noch einmal, falls dasselbe Konto mehrere Aufnahmen zugleich hochgeladen hat: diese hier bleibt.
    await discardSurplusMedia(ownerId, MAX_UNSHARED_MEDIA - 1, id);
    return { ok: true, media: toMediaStatus(row) };
  } catch (error) {
    await rm(partFile, { force: true }).catch(() => {});
    if (error instanceof UploadRefused) return error.failure;
    if (signal?.aborted || (error as NodeJS.ErrnoException).code === "ABORT_ERR" || (error as NodeJS.ErrnoException).code === "ERR_STREAM_PREMATURE_CLOSE") {
      return refuse(400, "incomplete", "Das Hochladen wurde abgebrochen.");
    }
    if ((error as NodeJS.ErrnoException).code === "ENOSPC") {
      console.error("[media] Laufwerk voll beim Schreiben einer Aufnahme.");
      return refuse(507, "storage", "Der Speicher für Aufnahmen ist gerade voll. Versuch es bitte später noch einmal.");
    }
    console.error("[media] Upload gescheitert", error);
    return refuse(500, "failed", "Die Aufnahme konnte nicht gespeichert werden. Versuch es bitte noch einmal.");
  }
}

/* ─────────────────────────────── Verwerfen ─────────────────────────────── */

export type DiscardOutcome = { ok: true } | { ok: false; status: number; code: MediaErrorCode; error: string };

/**
 * Löscht eine eigene Aufnahme, die noch zu keinem Beitrag gehört (neu aufgenommen, abgebrochen).
 * Geteilte Aufnahmen verschwinden nur mit ihrem Beitrag (`deletePost`).
 */
export async function discardOwnMedia(id: string, ownerId: string): Promise<DiscardOutcome> {
  const outcome = db.transaction((tx): DiscardOutcome & { keys?: Array<string | null> } => {
    const row = tx.select().from(media).where(eq(media.id, id)).get();
    if (!row || row.ownerId !== ownerId) return { ok: false, status: 404, code: "not-found", error: "Diese Aufnahme gibt es nicht." };
    const used = tx.select({ id: posts.id }).from(posts).where(eq(posts.mediaId, id)).get();
    if (used) return { ok: false, status: 409, code: "in-use", error: "Diese Aufnahme gehört zu einem Beitrag. Lösche den Beitrag, um sie zu entfernen." };
    tx.delete(media).where(eq(media.id, id)).run();
    return { ok: true, keys: [row.storageKey, row.posterKey] };
  });
  if (!outcome.ok) return outcome;
  // Läuft gerade die Umwandlung, räumt sie ihre Zwischendateien selbst weg, sobald sie die Zeile vermisst.
  await removeMediaFiles([...(outcome.keys ?? []), partKey(id, "up")]);
  return { ok: true };
}

/**
 * Behält von den nie geteilten Aufnahmen eines Kontos die `keep` jüngsten und verwirft die älteren
 * samt Dateien (`alwaysKeep` bleibt in jedem Fall und zählt nicht mit). Was hier weicht, sind
 * Reste – Tab geschlossen, Funkloch, mehrmals neu aufgenommen: der Composer braucht immer nur die
 * aktuelle Aufnahme. Gibt zurück, wie viele verworfen wurden.
 */
export async function discardSurplusMedia(ownerId: string, keep: number, alwaysKeep?: string): Promise<number> {
  const unshared = db
    .select({ id: media.id })
    .from(media)
    .leftJoin(posts, eq(posts.mediaId, media.id))
    .where(and(eq(media.ownerId, ownerId), isNull(posts.id)))
    // Jüngste zuerst; bei gleicher Millisekunde entscheidet die Reihenfolge des Anlegens.
    .orderBy(desc(media.createdAt), desc(sql`${media}.rowid`))
    .all()
    .filter((row) => row.id !== alwaysKeep);

  let discarded = 0;
  for (const row of unshared.slice(Math.max(0, keep))) {
    if ((await discardOwnMedia(row.id, ownerId)).ok) discarded += 1;
  }
  return discarded;
}
