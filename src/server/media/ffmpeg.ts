import "server-only";

import { spawn, type StdioOptions } from "node:child_process";
import os from "node:os";

import { PEAK_COUNT, peaksFromPcm16 } from "@/lib/media/peaks";
import { DURATION_TOLERANCE_MS, maxSeconds, type MediaKind } from "@/lib/media/rules";

/**
 * Aufrufe von ffmpeg und ffprobe.
 *
 * Sicherheitsregeln:
 *  - `spawn` mit einer festen Liste von Argumenten, nie über eine Shell;
 *  - der Demuxer wird mit `-f` aus der Prüfung des Dateianfangs erzwungen, ffmpeg rät also nie
 *    ein Textformat (Wiedergabeliste, concat-Skript);
 *  - `-protocol_whitelist file`: kein http, kein concat:, kein pipe auf der Eingabeseite;
 *  - Ein- und Ausgabe sind absolute Pfade aus selbst erzeugten Namen, übergeben als `file:<Pfad>`;
 *  - jeder Lauf hat eine Frist und wird danach hart beendet;
 *  - nur die erste Bild- und die erste Tonspur werden übernommen; Metadaten (auch der Aufnahmeort),
 *    Kapitel, Untertitel und Datenspuren fallen weg.
 */
const FFMPEG = "ffmpeg";
const FFPROBE = "ffprobe";

export type FfmpegFailure = "timeout" | "exit" | "spawn" | "output-too-large";

export class FfmpegError extends Error {
  constructor(
    readonly reason: FfmpegFailure,
    message: string,
    readonly stderr = "",
  ) {
    super(message);
    this.name = "FfmpegError";
  }
}

type RunOptions = { timeoutMs: number; captureStdout?: boolean; maxStdoutBytes?: number };

function run(bin: string, args: readonly string[], options: RunOptions): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const stdio: StdioOptions = ["ignore", options.captureStdout ? "pipe" : "ignore", "pipe"];
    // Nichts aus der Umgebung des Servers (Schlüssel, Adressen) gelangt in das Werkzeug.
    const toolEnv: Record<string, string> = { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", LANG: "C" };
    const child = spawn(bin, [...args], { shell: false, stdio, env: toolEnv as NodeJS.ProcessEnv, cwd: os.tmpdir() });

    // Niedrigere Priorität: das Umwandeln soll Anfragen an die Seite nie ausbremsen.
    if (child.pid) {
      try {
        os.setPriority(child.pid, 10);
      } catch {
        /* in manchen Containern nicht erlaubt */
      }
    }

    const chunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = "";
    let settled = false;
    let failure: FfmpegError | null = null;

    const timer = setTimeout(() => {
      failure = new FfmpegError("timeout", `${bin} lief länger als ${options.timeoutMs} ms`);
      child.kill("SIGKILL");
    }, options.timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (options.maxStdoutBytes && stdoutBytes > options.maxStdoutBytes) {
        failure ??= new FfmpegError("output-too-large", `${bin} lieferte mehr als ${options.maxStdoutBytes} Bytes`);
        child.kill("SIGKILL");
        return;
      }
      chunks.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString("utf8").slice(0, 4096 - stderr.length);
    });

    const finish = (error: FfmpegError | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({ stdout: Buffer.concat(chunks), stderr });
    };

    child.on("error", (error) => finish(new FfmpegError("spawn", error.message)));
    child.on("close", (code, signal) => {
      if (failure) return finish(failure);
      if (code === 0) return finish(null);
      finish(new FfmpegError("exit", `${bin} endete mit ${code ?? signal}`, stderr));
    });
  });
}

/** Vor jeder Eingabe: still, ohne Rückfragen, nur lokale Dateien. */
const INPUT_GUARD = ["-hide_banner", "-nostdin", "-loglevel", "error", "-protocol_whitelist", "file"] as const;

export type ProbeResult = {
  /** `null`, wenn die Datei keine Dauer nennt (WebM aus dem MediaRecorder) */
  durationSec: number | null;
  sizeBytes: number | null;
  video?: { codec: string; profile?: string; bitRate?: number; width: number; height: number; pixFmt?: string; fps?: number; rotation: number };
  audio?: { codec: string; channels?: number; sampleRate?: number };
  /** Namen aller Metadaten-Einträge (Datei und Spuren), z. B. „location“ – für Prüfungen */
  tagNames: string[];
};

type RawProbe = {
  format?: { duration?: string; size?: string; tags?: Record<string, string> };
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    profile?: string;
    pix_fmt?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    bit_rate?: string;
    channels?: number;
    sample_rate?: string;
    tags?: Record<string, string>;
    side_data_list?: Array<{ rotation?: number }>;
  }>;
};

function toNumber(value: string | number | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseRate(rate: string | undefined): number | undefined {
  if (!rate) return undefined;
  const [numerator, denominator] = rate.split("/").map(Number);
  if (!numerator || !denominator) return undefined;
  return numerator / denominator;
}

/** Liest Dauer, Spuren und Maße. Wirft `FfmpegError`, wenn die Datei nicht lesbar ist. */
export async function probe(file: string, demuxer: string): Promise<ProbeResult> {
  const { stdout } = await run(
    FFPROBE,
    ["-v", "error", "-protocol_whitelist", "file", "-f", demuxer, "-show_format", "-show_streams", "-of", "json", "-i", `file:${file}`],
    { timeoutMs: 20_000, captureStdout: true, maxStdoutBytes: 2_000_000 },
  );
  let raw: RawProbe;
  try {
    raw = JSON.parse(stdout.toString("utf8")) as RawProbe;
  } catch {
    throw new FfmpegError("exit", "ffprobe lieferte keine lesbare Antwort");
  }
  const result: ProbeResult = {
    durationSec: toNumber(raw.format?.duration) ?? null,
    sizeBytes: toNumber(raw.format?.size) ?? null,
    tagNames: Object.keys(raw.format?.tags ?? {}),
  };
  for (const stream of raw.streams ?? []) {
    result.tagNames.push(...Object.keys(stream.tags ?? {}));
    if (stream.codec_type === "video" && !result.video && stream.width && stream.height) {
      result.video = {
        codec: stream.codec_name ?? "unknown",
        profile: stream.profile,
        bitRate: toNumber(stream.bit_rate),
        width: stream.width,
        height: stream.height,
        pixFmt: stream.pix_fmt,
        fps: parseRate(stream.avg_frame_rate),
        rotation: stream.side_data_list?.find((entry) => typeof entry.rotation === "number")?.rotation ?? 0,
      };
    } else if (stream.codec_type === "audio" && !result.audio) {
      result.audio = { codec: stream.codec_name ?? "unknown", channels: stream.channels, sampleRate: toNumber(stream.sample_rate) };
    }
  }
  return result;
}

/** Warum eine Aufnahme nicht angenommen wird – das sind Antworten an den Menschen, keine Pannen. */
export type RejectionCode = "too-long" | "no-audio" | "no-video" | "frame-too-large" | "unreadable";

export class MediaRejectedError extends Error {
  constructor(readonly code: RejectionCode) {
    super(code);
    this.name = "MediaRejectedError";
  }
}

/** Längste zulässige Dauer in Sekunden, einschließlich des Spielraums. */
export function durationCapSeconds(kind: MediaKind): number {
  return maxSeconds(kind) + DURATION_TOLERANCE_MS / 1000;
}

const MAX_INPUT_PIXELS = 3840 * 2160;
/** Darüber wird ein H.264-Bild neu kodiert statt übernommen. */
const MAX_COPY_VIDEO_BITRATE = 4_500_000;

export type NormalizePlan = {
  /** Die Bildspur ist schon so, wie wir sie ausliefern (H.264, 8 Bit 4:2:0, höchstens 720p): unverändert übernehmen. */
  copyVideo: boolean;
  audioChannels: 0 | 1 | 2;
};

/**
 * Entscheidet, was mit der Datei geschieht. Ton wird immer neu nach AAC kodiert (das kostet kaum
 * etwas und ergibt saubere Zeitmarken). Das Bild wird nur dann unverändert übernommen, wenn es
 * schon überall spielt – so ist ein Video aus Safari in einer Sekunde fertig.
 */
export function planNormalization(kind: MediaKind, info: ProbeResult): NormalizePlan {
  if (info.durationSec !== null && info.durationSec > durationCapSeconds(kind)) throw new MediaRejectedError("too-long");

  const audioChannels: NormalizePlan["audioChannels"] = info.audio ? ((info.audio.channels ?? 1) >= 2 ? 2 : 1) : 0;
  if (kind === "audio") {
    if (!info.audio) throw new MediaRejectedError("no-audio");
    return { copyVideo: false, audioChannels };
  }

  const video = info.video;
  if (!video) throw new MediaRejectedError("no-video");
  if (video.width * video.height > MAX_INPUT_PIXELS) throw new MediaRejectedError("frame-too-large");

  const bitRate = video.bitRate ?? (info.sizeBytes !== null && info.durationSec ? Math.round((info.sizeBytes * 8) / info.durationSec) : undefined);
  const copyVideo =
    video.codec === "h264" &&
    (video.pixFmt === "yuv420p" || video.pixFmt === "yuvj420p") &&
    ["Constrained Baseline", "Baseline", "Main", "High"].includes(video.profile ?? "") &&
    Math.max(video.width, video.height) <= 1280 &&
    Math.min(video.width, video.height) <= 720 &&
    (video.fps ?? 30) <= 61 &&
    bitRate !== undefined &&
    bitRate <= MAX_COPY_VIDEO_BITRATE;

  return { copyVideo, audioChannels };
}

/**
 * Höchstens 720p, nie vergrößert: quer passt in 1280×720, hochkant (iPhone) in 720×1280. Gerade
 * Maße, quadratische Bildpunkte, höchstens 30 Bilder je Sekunde, 8 Bit 4:2:0. Eine Drehung aus
 * den Metadaten wendet ffmpeg vor dem Filter an.
 */
const VIDEO_FILTER =
  "scale=w='min(iw,if(gt(iw,ih),1280,720))':h='min(ih,if(gt(iw,ih),720,1280))':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=fps='min(30,source_fps)',format=yuv420p";

function audioArgs(channels: 1 | 2): string[] {
  return ["-af", "aresample=async=1:first_pts=0", "-c:a", "aac", "-b:a", channels === 2 ? "128k" : "96k", "-ac", String(channels), "-ar", "48000"];
}

export function buildNormalizeArgs(kind: MediaKind, plan: NormalizePlan, input: string, demuxer: string, output: string): string[] {
  // Eine Sekunde mehr als erlaubt: ist die Ausgabe länger als die Grenze, war die Aufnahme zu lang.
  const cutSeconds = durationCapSeconds(kind) + 1;
  const args: string[] = [...INPUT_GUARD, "-y", "-f", demuxer, "-i", `file:${input}`];

  if (kind === "video") args.push("-map", "0:v:0", "-map", "0:a:0?");
  else args.push("-map", "0:a:0", "-vn");

  args.push("-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1", "-fflags", "+bitexact", "-t", String(cutSeconds), "-max_muxing_queue_size", "2048");

  if (kind === "video") {
    if (plan.copyVideo) {
      args.push("-c:v", "copy");
    } else {
      args.push(
        "-vf", VIDEO_FILTER,
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "23",
        "-maxrate", "2500k",
        "-bufsize", "5000k",
        "-profile:v", "high",
        "-pix_fmt", "yuv420p",
        "-g", "60",
      );
    }
  }
  if (plan.audioChannels !== 0) args.push(...audioArgs(plan.audioChannels));

  // faststart: das Verzeichnis der Datei steht vorn – Abspielen und Springen beginnen sofort.
  args.push("-movflags", "+faststart", "-f", kind === "video" ? "mp4" : "ipod", `file:${output}`);
  return args;
}

export async function normalize(kind: MediaKind, plan: NormalizePlan, input: string, demuxer: string, output: string): Promise<void> {
  // Großzügig: zwei Minuten 720p brauchen auf einem Kern gut eine Minute.
  const timeoutMs = kind === "video" ? 10 * 60_000 : 3 * 60_000;
  await run(FFMPEG, buildNormalizeArgs(kind, plan, input, demuxer, output), { timeoutMs });
}

/** Ein aussagekräftiges Bild aus der ersten Sekunde, höchstens 720 Punkte breit, als JPEG. */
export async function extractPoster(input: string, demuxer: string, output: string): Promise<void> {
  await run(
    FFMPEG,
    [
      ...INPUT_GUARD, "-y",
      "-f", demuxer, "-i", `file:${input}`,
      "-map", "0:v:0", "-an", "-sn", "-dn", "-map_metadata", "-1",
      "-frames:v", "1",
      "-vf", "thumbnail=n=24,scale=w='min(iw,720)':h=-2,format=yuvj420p",
      "-c:v", "mjpeg", "-q:v", "4", "-fflags", "+bitexact",
      "-f", "mjpeg", `file:${output}`,
    ],
    { timeoutMs: 30_000 },
  );
}

/** Dekodiert die Tonspur zu 8 kHz mono und verdichtet sie zu `PEAK_COUNT` Werten 0–1. */
export async function computePeaks(input: string, demuxer: string, kind: MediaKind): Promise<number[]> {
  const cutSeconds = durationCapSeconds(kind) + 1;
  const { stdout } = await run(
    FFMPEG,
    [
      ...INPUT_GUARD,
      "-f", demuxer, "-i", `file:${input}`,
      "-map", "0:a:0", "-vn", "-sn", "-dn",
      "-t", String(cutSeconds),
      "-ac", "1", "-ar", "8000",
      "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1",
    ],
    { timeoutMs: 60_000, captureStdout: true, maxStdoutBytes: 16_000 * (cutSeconds + 5) },
  );
  return peaksFromPcm16(stdout, PEAK_COUNT);
}

/** Ein „fehlt“ wird nach dieser Zeit neu geprüft: wer ffmpeg nachinstalliert, braucht keinen Neustart. */
const RECHECK_MISSING_MS = 60_000;

type ToolCheck = { startedAt: number; result: Promise<boolean>; outcome: boolean | null };
type ToolStore = { check: ToolCheck | null; lastOutcome: boolean | null };

// Auf `globalThis`: der Start des Servers und die Routen sehen denselben Stand.
const toolGlobal = globalThis as typeof globalThis & { __thinkleFfmpeg?: ToolStore };
const tools: ToolStore = (toolGlobal.__thinkleFfmpeg ??= { check: null, lastOutcome: null });

async function checkTools(): Promise<boolean> {
  try {
    const [encoders] = await Promise.all([
      run(FFMPEG, ["-hide_banner", "-encoders"], { timeoutMs: 10_000, captureStdout: true, maxStdoutBytes: 1_000_000 }),
      run(FFPROBE, ["-version"], { timeoutMs: 10_000, captureStdout: true, maxStdoutBytes: 100_000 }),
    ]);
    const list = encoders.stdout.toString("utf8");
    return /\blibx264\b/.test(list) && /\baac\b/.test(list) && /\bmjpeg\b/.test(list);
  } catch {
    return false;
  }
}

/**
 * Sind ffmpeg und ffprobe da und können, was wir brauchen? Ein „ja“ gilt für den ganzen
 * Serverprozess; ein „nein“ wird frühestens nach einer Minute noch einmal geprüft.
 */
export function ffmpegAvailable(now = Date.now()): Promise<boolean> {
  const current = tools.check;
  if (current && (current.outcome !== false || now - current.startedAt < RECHECK_MISSING_MS)) return current.result;

  const check: ToolCheck = { startedAt: now, outcome: null, result: Promise.resolve(false) };
  check.result = checkTools().then((ok) => {
    check.outcome = ok;
    tools.lastOutcome = ok;
    return ok;
  });
  tools.check = check;
  return check.result;
}

/** Was die letzte Prüfung ergab, ohne zu warten – `null`, solange noch keine abgeschlossen ist. */
export function ffmpegKnown(): boolean | null {
  return tools.lastOutcome;
}
