import "server-only";

import { rm, stat } from "node:fs/promises";

import { PEAK_COUNT } from "@/lib/media/peaks";
import type { MediaKind } from "@/lib/media/rules";

import { computePeaks, durationCapSeconds, extractPoster, FfmpegError, MediaRejectedError, normalize, planNormalization, probe, type ProbeResult } from "./ffmpeg";
import { demuxerFor, type MediaContainer } from "./sniff";

/**
 * Macht aus einer hochgeladenen Datei das, was jedes Apple-Gerät, Chromium und Firefox abspielen:
 * Audio als AAC in MP4 (.m4a), Video als H.264 + AAC in MP4 mit vorangestelltem Verzeichnis,
 * höchstens 720p, ohne Metadaten. Dazu die wahre Dauer, die Wellenform und – bei Video – ein
 * Standbild und die Maße. Diese Datei kennt keine Datenbank; sie arbeitet nur mit Pfaden.
 */
export type ProcessInput = {
  kind: MediaKind;
  /** die hochgeladene Datei */
  input: string;
  /** ihr Format laut Dateianfang */
  container: MediaContainer;
  /** Ziel der abspielbaren Datei (wird überschrieben) */
  output: string;
  /** Ziel des Standbilds; nur bei Video benutzt */
  poster: string;
};

export type ProcessedMedia = {
  mime: "audio/mp4" | "video/mp4";
  sizeBytes: number;
  durationMs: number;
  width: number | null;
  height: number | null;
  /** `PEAK_COUNT` Werte 0–1 oder `null`, wenn das Video keinen Ton hat */
  peaks: number[] | null;
  hasPoster: boolean;
};

/** Wirft `MediaRejectedError` (Antwort an den Menschen) oder `FfmpegError` (Panne). */
export async function processFile({ kind, input, container, output, poster }: ProcessInput): Promise<ProcessedMedia> {
  let info: ProbeResult;
  try {
    info = await probe(input, demuxerFor(container));
  } catch (error) {
    // Der Dateianfang passte, der Rest ist nicht lesbar: beschädigt oder etwas anderes als behauptet.
    if (error instanceof FfmpegError && error.reason === "exit") throw new MediaRejectedError("unreadable");
    throw error;
  }
  const plan = planNormalization(kind, info);

  try {
    await normalize(kind, plan, input, demuxerFor(container), output);
  } catch (error) {
    await rm(output, { force: true });
    if (error instanceof FfmpegError && error.reason === "exit") throw new MediaRejectedError("unreadable");
    throw error;
  }

  try {
    // Maßgeblich ist die fertige Datei: ihre Dauer, ihre Maße.
    const result = await probe(output, "mov");
    if (result.durationSec === null || result.durationSec <= 0) throw new MediaRejectedError("unreadable");
    if (result.durationSec > durationCapSeconds(kind)) throw new MediaRejectedError("too-long");
    if (kind === "audio" && !result.audio) throw new MediaRejectedError("no-audio");
    if (kind === "video" && !result.video) throw new MediaRejectedError("no-video");

    let peaks: number[] | null = null;
    if (result.audio) {
      const computed = await computePeaks(output, "mov", kind);
      peaks = computed.length === PEAK_COUNT ? computed : null;
    }

    let hasPoster = false;
    let width: number | null = null;
    let height: number | null = null;
    if (kind === "video" && result.video) {
      // Eine übernommene Bildspur kann gedreht gespeichert sein (iPhone hochkant): Maße wie gezeigt.
      const rotated = Math.abs(result.video.rotation) % 180 === 90;
      width = rotated ? result.video.height : result.video.width;
      height = rotated ? result.video.width : result.video.height;
      try {
        await extractPoster(output, "mov", poster);
        hasPoster = (await stat(poster)).size > 0;
      } catch {
        // Ohne Standbild bleibt das Video abspielbar; der Player zeigt dann eine ruhige Fläche.
        await rm(poster, { force: true });
      }
    }

    return {
      mime: kind === "video" ? "video/mp4" : "audio/mp4",
      sizeBytes: (await stat(output)).size,
      durationMs: Math.round(result.durationSec * 1000),
      width,
      height,
      peaks,
      hasPoster,
    };
  } catch (error) {
    await Promise.all([rm(output, { force: true }), rm(poster, { force: true })]);
    throw error;
  }
}
