import "server-only";

import type { MediaKind } from "@/lib/media/rules";

/**
 * Erkennt das Format einer Datei an ihren ersten Bytes. Was der Browser als Typ angibt, zählt
 * nie. Angenommen werden genau: MP4/M4A/MOV (ISO BMFF), WebM, Ogg, MP3 und WAV.
 */
export type MediaContainer = "mp4" | "webm" | "ogg" | "mp3" | "wav";

/** So viele Bytes vom Anfang will `sniffMedia()` sehen (der DocType von WebM steht nicht ganz vorn). */
export const SNIFF_BYTES = 64;

/** ISO-BMFF-Marken von Standbildern (HEIC, AVIF …): keine Aufnahmen. */
const IMAGE_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1", "avif", "avis", "crx ", "jxl "]);

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let index = start; index < end && index < bytes.length; index++) out += String.fromCharCode(bytes[index] ?? 0);
  return out;
}

function includesAscii(bytes: Uint8Array, needle: string, limit: number): boolean {
  const max = Math.min(bytes.length, limit) - needle.length;
  outer: for (let index = 0; index <= max; index++) {
    for (let offset = 0; offset < needle.length; offset++) {
      if (bytes[index + offset] !== needle.charCodeAt(offset)) continue outer;
    }
    return true;
  }
  return false;
}

export function sniffMedia(head: Uint8Array): MediaContainer | null {
  if (head.length < 12) return null;

  // ISO BMFF: [4 Bytes Größe]["ftyp"][Marke]. Bruchstücke, die mit styp/moof beginnen, sind keine Dateien.
  if (ascii(head, 4, 8) === "ftyp") {
    return IMAGE_BRANDS.has(ascii(head, 8, 12).toLowerCase()) ? null : "mp4";
  }

  // EBML-Kopf. Nur DocType „webm“ – kein allgemeines Matroska.
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return includesAscii(head, "webm", SNIFF_BYTES) ? "webm" : null;
  }

  if (ascii(head, 0, 4) === "OggS") return "ogg";
  if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WAVE") return "wav";

  // MP3: ID3v2-Kennung oder der Kopf eines MPEG-Audio-Rahmens mit Layer III.
  if (ascii(head, 0, 3) === "ID3") return "mp3";
  const b0 = head[0] ?? 0;
  const b1 = head[1] ?? 0;
  const b2 = head[2] ?? 0;
  const frameSync = b0 === 0xff && (b1 & 0xe0) === 0xe0;
  const versionOk = (b1 & 0x18) !== 0x08;
  const layer3 = (b1 & 0x06) === 0x02;
  const bitrateOk = (b2 & 0xf0) !== 0xf0 && (b2 & 0xf0) !== 0x00;
  const sampleRateOk = (b2 & 0x0c) !== 0x0c;
  if (frameSync && versionOk && layer3 && bitrateOk && sampleRateOk) return "mp3";

  return null;
}

/** Ein Video muss MP4 oder WebM sein; als Audio geht jedes der fünf Formate. */
export function containerAllowedFor(kind: MediaKind, container: MediaContainer): boolean {
  return kind === "audio" || container === "mp4" || container === "webm";
}

/** Typ der hochgeladenen Datei für die Datenbank – aus dem Dateianfang, nie vom Browser. */
export function uploadedMime(kind: MediaKind, container: MediaContainer): string {
  switch (container) {
    case "mp4":
      return kind === "video" ? "video/mp4" : "audio/mp4";
    case "webm":
      return kind === "video" ? "video/webm" : "audio/webm";
    case "ogg":
      return "audio/ogg";
    case "mp3":
      return "audio/mpeg";
    case "wav":
      return "audio/wav";
  }
}

/**
 * Der Demuxer, den ffmpeg benutzen MUSS (`-f`). So rät ffmpeg nie ein Textformat (Wiedergabeliste,
 * concat-Skript), über das es fremde Dateien oder Adressen öffnen könnte.
 */
export function demuxerFor(container: MediaContainer): string {
  switch (container) {
    case "mp4":
      return "mov";
    case "webm":
      return "matroska";
    case "ogg":
      return "ogg";
    case "mp3":
      return "mp3";
    case "wav":
      return "wav";
  }
}

export function containerFromMime(mime: string): MediaContainer | null {
  switch (mime) {
    case "audio/mp4":
    case "video/mp4":
      return "mp4";
    case "audio/webm":
    case "video/webm":
      return "webm";
    case "audio/ogg":
      return "ogg";
    case "audio/mpeg":
      return "mp3";
    case "audio/wav":
      return "wav";
    default:
      return null;
  }
}
