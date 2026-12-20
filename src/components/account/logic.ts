/**
 * Kleine, reine Hilfen der Kontoseiten – ohne Browser und ohne Server, darum gut zu testen.
 */

/** Hängt das Ziel nach dem Anmelden (`weiter`) an eine Adresse der Kontoseiten, wenn es eines gibt. */
export function withNext(path: string, next: string | null | undefined): string {
  return next && next !== "/" ? `${path}?weiter=${encodeURIComponent(next)}` : path;
}

/** Erster Wert eines Suchparameters (Next.js liefert bei Wiederholung eine Liste). */
export function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Kantenlänge des gespeicherten Profilbilds in Pixeln. */
export const AVATAR_SIZE = 256;

/**
 * Der größte mittige quadratische Ausschnitt eines Bilds: `sx`/`sy` ist die obere linke Ecke,
 * `side` die Kantenlänge (alles in Pixeln des Originals).
 */
export function centeredSquare(width: number, height: number): { sx: number; sy: number; side: number } {
  const side = Math.max(0, Math.floor(Math.min(width, height)));
  return { sx: Math.floor((width - side) / 2), sy: Math.floor((height - side) / 2), side };
}

const BROWSERS: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\bOPR\/|\bOpera\b/, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\bFirefox\/|\bFxiOS\//, "Firefox"],
  [/\bChrome\/|\bCriOS\/|\bChromium\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bMacintosh\b|\bMac OS X\b/, "Mac"],
  [/\bWindows\b/, "Windows"],
  [/\bCrOS\b/, "Chromebook"],
  [/\bLinux\b|\bX11\b/, "Linux"],
];

/**
 * Macht aus der Kennung eines Browsers (User-Agent) einen Hinweis, an dem man sein Gerät
 * wiedererkennt: „Safari auf iPhone“. Nur ein Hinweis – die Kennung lässt sich frei wählen.
 */
export function deviceHint(userAgent: string | null | undefined): string {
  const text = (userAgent ?? "").slice(0, 400);
  const browser = BROWSERS.find(([pattern]) => pattern.test(text))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(text))?.[1];
  if (browser && system) return `${browser} auf ${system}`;
  return browser ?? system ?? "Unbekanntes Gerät";
}

/** Bringt eine Eingabe in die Form eines Benutzernamens: klein, ohne „@“ und Leerzeichen. */
export function tidyUsername(input: string): string {
  return input.trim().toLowerCase().replace(/^@+/, "").replace(/\s+/g, "_");
}
