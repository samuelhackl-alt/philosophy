import "server-only";

import { getSqlite } from "@/db";

/**
 * Kurzes Gedächtnis des Serverprozesses für Ergebnisse, die für alle gleich sind und über den
 * ganzen Bestand rechnen: die Zahlen der Themen, die Rangfolge der Köpfe, die aktivsten Köpfe
 * eines Themas, der Essay der Woche. Ohne es rechnete jede Seite diese Abfragen neu – bei großem
 * Bestand stand der Server dabei für alle anderen.
 *
 * Regeln:
 * - Hinein gehört nur, was nicht von der schauenden Person abhängt, und davon nur Kennungen und
 *   Zahlen. Namen, Bilder und „Du folgst“ liest jede Anfrage frisch – so zeigt das Gedächtnis nie
 *   ein gesperrtes Konto und nie einen alten Namen.
 * - Ein Eintrag gilt höchstens `SHARED_TTL_MS`. `forgetShared()` leert alles sofort: nach jedem
 *   Veröffentlichen, Ausblenden, Zurückziehen und Löschen (das erledigt der Suchindex in
 *   `indexPost` / `unindexPost` gleich mit), nach einer Sperre und wenn sich ändert, wem ein Thema folgt.
 * - Schreibt ein anderes Programm in die Datenbank (`npm run seed`, eine eingespielte Sicherung),
 *   merkt das die nächste Anfrage an `PRAGMA data_version` und leert ebenfalls.
 * - Es ist kein Zähler in der Datenbank: nach einem Neustart ist es leer, und nichts hängt davon ab.
 *
 * Unter vitest ist es ausgeschaltet: Tests schreiben auch direkt in die Datenbank und prüfen Zahlen
 * gleich danach. `setSharedMemory(true)` schaltet es für die Tests des Gedächtnisses selbst ein.
 */
export const SHARED_TTL_MS = 45_000;

type Entry = { value: unknown; expiresAt: number };
type Store = { entries: Map<string, Entry>; dataVersion: number | null };

const globalStore = globalThis as typeof globalThis & { __thinkleShared?: Store };
const store: Store = (globalStore.__thinkleShared ??= { entries: new Map(), dataVersion: null });

let enabled = !process.env.VITEST;

/** Hat seit dem letzten Blick eine andere Verbindung geschrieben? Dann stimmt nichts Gemerktes mehr. */
function dropIfChangedElsewhere(): void {
  const version = getSqlite().pragma("data_version", { simple: true }) as number;
  if (store.dataVersion !== version) {
    store.dataVersion = version;
    store.entries.clear();
  }
}

/**
 * Liefert das gemerkte Ergebnis zu `key` oder rechnet es mit `compute` neu. Das Ergebnis teilen
 * sich alle Anfragen: Wer es bekommt, verändert es nicht.
 */
export function remember<T>(key: string, compute: () => T, ttlMs: number = SHARED_TTL_MS): T {
  if (!enabled) return compute();
  dropIfChangedElsewhere();
  const now = Date.now();
  const hit = store.entries.get(key);
  if (hit && hit.expiresAt > now) return hit.value as T;
  const value = compute();
  store.entries.set(key, { value, expiresAt: now + ttlMs });
  return value;
}

/**
 * Leert das Gedächtnis: Die nächste Anfrage rechnet alles neu. Mit `key` nur diesen einen Eintrag –
 * für Änderungen, die sonst nichts berühren (wer einem Thema folgt).
 */
export function forgetShared(key?: string): void {
  if (key === undefined) store.entries.clear();
  else store.entries.delete(key);
}

/** Nur für Tests: schaltet das Gedächtnis ein oder aus und leert es. */
export function setSharedMemory(on: boolean): void {
  enabled = on;
  store.entries.clear();
}
