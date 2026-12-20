import "server-only";

import { AI_MAX_RETRIES, AI_TIMEOUT_MS } from "./anthropic";

/**
 * Laufende KI-Aufrufe im Arbeitsspeicher dieses Serverprozesses.
 *
 * Ein Entwurf entsteht nicht während der Anfrage des Mitglieds, sondern gleich danach im
 * Hintergrund; die Oberfläche fragt den Stand ab. Dieses Register weiß, welche Aufrufe gerade
 * wirklich laufen. Steht in der Datenbank „pending“, aber hier ist nichts verzeichnet, dann hat
 * ein Neustart den Aufruf abgebrochen – beim nächsten Lesen wird er als fehlgeschlagen markiert.
 */
type Run = { startedAt: number; promise: Promise<void> | null };

const globalStore = globalThis as typeof globalThis & { __thinkleAiRuns?: Map<string, Run> };
const runs = (globalStore.__thinkleAiRuns ??= new Map<string, Run>());

/** Länger kann ein Aufruf samt Wiederholungen nicht dauern; danach gilt er als hängengeblieben. */
export const MAX_RUN_MS = AI_TIMEOUT_MS * (AI_MAX_RETRIES + 1) + 30_000;

/** Merkt vor, dass gleich ein Aufruf startet (zwischen Anlegen und Start soll nichts als verwaist gelten). */
export function markScheduled(key: string): void {
  if (!runs.get(key)?.promise) runs.set(key, { startedAt: Date.now(), promise: null });
}

/** Ist dieser Aufruf vorgemerkt oder unterwegs – und noch nicht überfällig? */
export function isRunActive(key: string, now = Date.now()): boolean {
  const run = runs.get(key);
  return run !== undefined && now - run.startedAt < MAX_RUN_MS;
}

/** Das Ende eines Aufrufs, der schon arbeitet; `null`, wenn keiner arbeitet. */
export function runningWork(key: string): Promise<void> | null {
  return runs.get(key)?.promise ?? null;
}

/**
 * Führt die Arbeit aus und verzeichnet sie für ihre Dauer. Wer das Ergebnis braucht, wartet auf
 * die Rückgabe; wer nicht warten will, nimmt `startRun`.
 */
export function trackRun<T>(key: string, work: () => Promise<T>): Promise<T> {
  const result = Promise.resolve().then(work);
  const run: Run = { startedAt: Date.now(), promise: null };
  run.promise = result
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      if (runs.get(key) === run) runs.delete(key);
    });
  runs.set(key, run);
  return result;
}

/**
 * Startet die Arbeit, ohne auf sie zu warten. Ein Fehler wird hier geschluckt, damit er den
 * Prozess nicht als „unhandled rejection“ trifft – die Arbeit selbst schreibt ihren Ausgang in
 * die Datenbank.
 */
export function startRun(key: string, work: () => Promise<unknown>): void {
  if (runningWork(key)) return;
  trackRun(key, work).catch(() => undefined);
}

export function forgetRun(key: string): void {
  runs.delete(key);
}

/**
 * Wartet, bis alle im Hintergrund gestarteten KI-Aufrufe fertig sind. Für Tests und für
 * Umgebungen, die einen Prozess nach der Antwort einfrieren: dort `after(() => settleAiRuns())`.
 */
export async function settleAiRuns(): Promise<void> {
  for (let round = 0; round < 20; round++) {
    const pending = [...runs.values()].flatMap((run) => (run.promise ? [run.promise] : []));
    if (pending.length === 0) return;
    await Promise.all(pending);
  }
}
