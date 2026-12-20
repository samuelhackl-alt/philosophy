/**
 * Verlässlicher Zufall: alles Erzeugte (Farbton eines Profilbilds, Wellenformen, Ringe eines
 * Essay-Umschlags) entsteht aus einem Text und sieht darum auf dem Server, im Browser und bei
 * jedem Aufruf gleich aus.
 */

/** Text → ganze Zahl (0 … 2³²−1). */
export function hashString(text: string): number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Liefert eine Funktion, die bei jedem Aufruf die nächste Zahl zwischen 0 und 1 gibt. */
export function seededRandom(seed: string | number): () => number {
  let a = typeof seed === "string" ? hashString(seed) : seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
