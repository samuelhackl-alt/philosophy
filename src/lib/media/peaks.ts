/**
 * Lautstärkeverlauf für die Wellenform: eine kurze Liste von Werten zwischen 0 und 1. Läuft im
 * Browser (Pegel während der Aufnahme) und auf dem Server (aus der fertigen Datei).
 */

/** So viele Werte speichert der Server je Aufnahme. */
export const PEAK_COUNT = 96;

/** Leise Aufnahmen werden nicht bis zur vollen Höhe aufgeblasen (etwa −26 dB). */
const MIN_REFERENCE = 0.05;

/** Teilt `values` in `count` Abschnitte und nimmt je Abschnitt den größten Wert. */
function bucketMax(length: number, count: number, read: (index: number) => number): number[] {
  const out = new Array<number>(count).fill(0);
  if (length === 0) return out;
  const size = length / count;
  for (let bucket = 0; bucket < count; bucket++) {
    const from = Math.floor(bucket * size);
    const to = Math.min(length, Math.max(from + 1, Math.floor((bucket + 1) * size)));
    let max = 0;
    for (let index = from; index < to; index++) {
      const value = read(index);
      if (value > max) max = value;
    }
    out[bucket] = max;
  }
  return out;
}

/** Setzt den lautesten Abschnitt auf 1 und rundet auf zwei Stellen. */
export function normalizePeaks(raw: readonly number[]): number[] {
  let reference = MIN_REFERENCE;
  for (const value of raw) if (value > reference) reference = value;
  return raw.map((value) => {
    const scaled = Number.isFinite(value) ? value / reference : 0;
    return Math.round(Math.max(0, Math.min(1, scaled)) * 100) / 100;
  });
}

/** Aus rohem Ton (16 Bit, mono, Little Endian – so liefert ihn ffmpeg) werden `count` Werte 0–1. */
export function peaksFromPcm16(pcm: Uint8Array, count = PEAK_COUNT): number[] {
  const samples = Math.floor(pcm.byteLength / 2);
  if (samples === 0 || count <= 0) return [];
  const view = new DataView(pcm.buffer, pcm.byteOffset, samples * 2);
  return normalizePeaks(bucketMax(samples, count, (index) => Math.abs(view.getInt16(index * 2, true)) / 32768));
}

/** Aus beliebig vielen Pegeln (0–1), z. B. während der Aufnahme gesammelt, werden `count` Werte. */
export function peaksFromLevels(levels: readonly number[], count = PEAK_COUNT): number[] {
  if (levels.length === 0 || count <= 0) return [];
  return normalizePeaks(bucketMax(levels.length, count, (index) => levels[index] ?? 0));
}

/**
 * Bringt gespeicherte Werte auf die Zahl der Balken, die gerade Platz haben. Jeder Balken bleibt
 * sichtbar (mindestens `floor`), damit auch Stille als Linie erkennbar ist.
 */
export function resamplePeaks(peaks: readonly number[], bars: number, floor = 0.08): number[] {
  if (bars <= 0) return [];
  if (peaks.length === 0) return new Array<number>(bars).fill(floor);
  const out: number[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const from = Math.floor((bar * peaks.length) / bars);
    const to = Math.max(from + 1, Math.floor(((bar + 1) * peaks.length) / bars));
    let max = 0;
    for (let index = from; index < to && index < peaks.length; index++) max = Math.max(max, peaks[index] ?? 0);
    out.push(Math.max(floor, Math.min(1, max)));
  }
  return out;
}

/** Prüft Werte aus der Datenbank oder vom Netz: nur endliche Zahlen, auf 0–1 begrenzt. */
export function cleanPeaks(input: unknown, maxCount = 400): number[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > maxCount) return null;
  const out: number[] = [];
  for (const value of input) {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    out.push(Math.max(0, Math.min(1, value)));
  }
  return out;
}
