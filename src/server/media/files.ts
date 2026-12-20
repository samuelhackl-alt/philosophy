import "server-only";

import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";

import { env } from "@/lib/env";

/** Ordner, in dem Aufnahmen liegen. Dateinamen werden immer selbst erzeugt, nie vom Nutzer übernommen. */
export function mediaDir(): string {
  // Der Kommentar hält den Paketierer davon ab, jeden Ordner namens „media“ ins Produktionspaket zu kopieren.
  const dir = path.join(/* turbopackIgnore: true */ env.DATA_DIR, "media");
  mkdirSync(dir, { recursive: true });
  return dir;
}

const STORAGE_KEY = /^[a-z0-9]{8,40}(\.[a-z0-9]{1,5})?$/;

/** Voller Pfad zu einer gespeicherten Datei. Wirft, wenn der Name nicht unserem Muster entspricht. */
export function mediaPath(storageKey: string): string {
  if (!STORAGE_KEY.test(storageKey)) throw new Error("Ungültiger Dateiname für eine Aufnahme.");
  return path.join(mediaDir(), storageKey);
}

/** Löscht Dateien von Aufnahmen. Fehlende Dateien sind kein Fehler. */
export async function removeMediaFiles(storageKeys: Array<string | null | undefined>): Promise<void> {
  await Promise.all(
    storageKeys
      .filter((key): key is string => typeof key === "string" && STORAGE_KEY.test(key))
      .map((key) => rm(path.join(mediaDir(), key), { force: true })),
  );
}
