import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import type { Media } from "@/db/schema";
import { whenMediaIdle } from "@/server/media/queue";
import { receiveUpload, type UploadOutcome } from "@/server/media/store";

/**
 * Echte Aufnahmen für Tests und lokale Beispieldaten: ffmpeg erzeugt eine kleine Datei (Ton mit
 * sprechähnlichem Auf und Ab, Testbild), die denselben Weg nimmt wie ein Upload aus dem Browser –
 * Prüfung am Dateianfang, Umwandlung, Wellenform, Standbild. Braucht ffmpeg und ffprobe.
 *
 *   const recording = await createReadyMedia(user.id, "audio");
 *   createThinkle({ authorId: user.id, kind: "audio", body: "…", mediaId: recording.id });
 */
export type SampleFormat = "webm" | "mp4" | "wav" | "mp3" | "ogg";

export type SampleOptions = {
  /** Länge in Sekunden (Standard 3) */
  seconds?: number;
  /** Format der „hochgeladenen“ Datei (Standard WebM – das, was Chromium aufnimmt) */
  format?: SampleFormat;
  /** Bildgröße eines Videos (Standard 640x360); z. B. "720x1280" für hochkant */
  size?: string;
  /** Tonhöhe in Hertz – verschiedene Werte ergeben unterscheidbare Aufnahmen */
  pitch?: number;
  /** zusätzliche Metadaten der Quelldatei, z. B. { location: "+52.5200+013.4050/" } */
  metadata?: Record<string, string>;
  /** Video ohne Tonspur */
  silent?: boolean;
};

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { shell: false, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 2000) stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${bin} endete mit ${code}: ${stderr.slice(0, 500)}`))));
  });
}

/** Erzeugt eine Beispieldatei in `dir` und gibt ihren Pfad zurück. */
export async function makeSampleFile(dir: string, kind: "audio" | "video", options: SampleOptions = {}): Promise<string> {
  const { seconds = 3, format = "webm", size = "640x360", pitch = 220, metadata = {}, silent = false } = options;
  const file = path.join(dir, `probe-${kind}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.${format}`);
  // Ein Ton, dessen Lautstärke wie beim Sprechen an- und abschwillt – ergibt eine lebendige Wellenform.
  const tone = `aevalsrc=0.7*sin(2*PI*${pitch}*t)*(0.25+0.75*abs(sin(2*PI*0.9*t))):s=48000:d=${seconds}`;
  const args = ["-hide_banner", "-loglevel", "error", "-y"];

  if (kind === "video") args.push("-f", "lavfi", "-i", `testsrc2=size=${size}:rate=30:duration=${seconds}`);
  if (!(kind === "video" && silent)) args.push("-f", "lavfi", "-i", tone);

  if (kind === "video") {
    if (format === "webm") args.push("-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "600k");
    else if (format === "mp4") args.push("-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-b:v", "800k");
    else throw new Error("Ein Video-Beispiel gibt es als webm oder mp4.");
  }
  if (!(kind === "video" && silent)) {
    if (format === "webm" || format === "ogg") args.push("-c:a", "libopus", "-b:a", "48k");
    else if (format === "mp4") args.push("-c:a", "aac", "-b:a", "96k");
    else if (format === "mp3") args.push("-c:a", "libmp3lame", "-b:a", "96k");
    else args.push("-c:a", "pcm_s16le", "-ar", "16000", "-ac", "1");
  }
  for (const [key, value] of Object.entries(metadata)) args.push("-metadata", `${key}=${value}`);
  if (format === "mp4") args.push("-movflags", "+use_metadata_tags");
  args.push(file);
  await run("ffmpeg", args);
  return file;
}

/** Schickt eine Datei durch denselben Weg wie ein Upload und wartet, bis sie verarbeitet ist. */
export async function uploadFile(ownerId: string, kind: "audio" | "video", file: string): Promise<{ outcome: UploadOutcome; media: Media | null }> {
  const { size } = await stat(file);
  const body = Readable.toWeb(createReadStream(file)) as unknown as ReadableStream<Uint8Array>;
  const outcome = await receiveUpload({ ownerId, kind, body, declaredLength: size });
  if (!outcome.ok) return { outcome, media: null };
  await whenMediaIdle();
  const media = db.select().from(schema.media).where(eq(schema.media.id, outcome.media.id)).get() ?? null;
  return { outcome, media };
}

/**
 * Legt für ein Konto eine fertige, abspielbare Aufnahme an (Status `ready`, Datei im Datenordner,
 * Wellenform, bei Video Standbild und Maße). Wirft, wenn die Verarbeitung scheitert.
 */
export async function createReadyMedia(ownerId: string, kind: "audio" | "video" = "audio", options: SampleOptions = {}): Promise<Media> {
  const dir = await mkdtemp(path.join(tmpdir(), "thinkle-probe-"));
  try {
    const file = await makeSampleFile(dir, kind, options);
    const { outcome, media } = await uploadFile(ownerId, kind, file);
    if (!outcome.ok) throw new Error(`Beispielaufnahme abgelehnt: ${outcome.error}`);
    if (!media || media.status !== "ready") throw new Error(`Beispielaufnahme nicht bereit (Status ${media?.status ?? "gelöscht"}).`);
    return media;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
