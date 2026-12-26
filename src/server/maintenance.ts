import "server-only";

/**
 * Hausarbeit des Servers: Was nach einer Frist verschwinden soll, verschwindet auch dann, wenn
 * gerade niemand etwas hochlädt.
 *
 * Ein Lauf (`runMaintenance`) erledigt fünf Dinge, jedes für sich – scheitert eines, laufen die
 * anderen trotzdem, und im Protokoll steht eine Zeile dazu:
 *  - nie geteilte Aufnahmen nach 24 Stunden löschen (`sweepAbandonedMedia`),
 *  - abgelaufene Sitzungen löschen,
 *  - abgelaufene Links zum Bestätigen und Zurücksetzen löschen (und, in derselben Tabelle, alte
 *    Vermerke über Sitzungen, die eine Sperre beendet hat),
 *  - alte Einträge der Anwesenheit löschen,
 *  - Zeilen im Verbrauchsbuch der KI löschen, die älter als 24 Stunden sind (`pruneAiUsage`).
 *
 * Angestoßen wird er auf zwei Wegen:
 *  - `startMaintenance()` (aus `src/instrumentation.ts`): kurz nach dem Start und danach stündlich;
 *  - `maintainSoon()`: nebenbei beim Herzschlag und bei jeder Anfrage nach einer Aufnahme,
 *    höchstens einmal je Stunde – das Netz darunter, falls der Zeitgeber einmal nicht läuft.
 *
 * Dieses Modul lädt alles Weitere erst im Lauf selbst: Wer es nur einbindet, berührt die Datenbank
 * nicht (wichtig beim Bauen, dort gibt es keine).
 */
const HOUR = 60 * 60 * 1000;
/** Der erste Lauf kommt kurz nach dem Start: erst soll der Server Anfragen beantworten können. */
const FIRST_RUN_AFTER_MS = 20_000;

type Timer = ReturnType<typeof setTimeout>;
type Store = {
  /** Beginn des letzten Laufs – egal, wer ihn angestoßen hat */
  lastRunAt: number;
  running: Promise<MaintenanceReport> | null;
  /** Zeitgeber dieses Serverprozesses; auf `globalThis`, damit nie zwei laufen */
  timers: { first: Timer; hourly: Timer } | null;
};

const globalStore = globalThis as typeof globalThis & { __thinkleMaintenance?: Store };
const store: Store = (globalStore.__thinkleMaintenance ??= { lastRunAt: 0, running: null, timers: null });

export type MaintenanceStep = "media" | "sessions" | "tokens" | "presence" | "aiUsage";
export type MaintenanceReport = { failed: MaintenanceStep[] };

const LABELS: Record<MaintenanceStep, string> = {
  media: "Nie geteilte Aufnahmen",
  sessions: "Abgelaufene Sitzungen",
  tokens: "Abgelaufene Links",
  presence: "Alte Einträge der Anwesenheit",
  aiUsage: "Alte Zeilen im Verbrauchsbuch der KI",
};

async function step(name: MaintenanceStep, failed: MaintenanceStep[], work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    failed.push(name);
    console.error(`[aufräumen] ${LABELS[name]} konnten nicht gelöscht werden: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function runOnce(now: number): Promise<MaintenanceReport> {
  const failed: MaintenanceStep[] = [];
  await step("media", failed, async () => {
    const { sweepAbandonedMedia } = await import("@/server/media/queue");
    await sweepAbandonedMedia(now);
  });
  await step("sessions", failed, async () => {
    const { deleteExpiredSessions } = await import("@/server/auth/session");
    deleteExpiredSessions(now);
  });
  await step("tokens", failed, async () => {
    const { deleteExpiredAuthTokens } = await import("@/server/auth/tokens");
    deleteExpiredAuthTokens(now);
  });
  await step("presence", failed, async () => {
    const { prunePresence } = await import("@/server/presence");
    prunePresence(now, true);
  });
  await step("aiUsage", failed, async () => {
    const { pruneAiUsage } = await import("@/server/ai/usage");
    pruneAiUsage(now);
  });
  return { failed };
}

/** Ein Lauf der Hausarbeit. Wirft nie; `failed` nennt, was nicht gelang. Läuft schon einer, wird auf ihn gewartet. */
export function runMaintenance(now = Date.now()): Promise<MaintenanceReport> {
  if (store.running) return store.running;
  store.lastRunAt = now;
  const run = runOnce(now).finally(() => {
    if (store.running === run) store.running = null;
  });
  store.running = run;
  return run;
}

/** Stößt die Hausarbeit an, wenn der letzte Lauf über eine Stunde her ist – ohne die laufende Anfrage aufzuhalten. */
export function maintainSoon(now = Date.now()): void {
  if (now - store.lastRunAt < HOUR) return;
  void runMaintenance(now);
}

/** Wartet, bis kein Lauf mehr unterwegs ist – für Tests und Skripte. */
export async function whenMaintenanceIdle(): Promise<void> {
  while (store.running) await store.running;
}

/**
 * Startet die Zeitgeber: ein Lauf kurz nach dem Start, danach stündlich. Einmal je Serverprozess;
 * weitere Aufrufe tun nichts. Die Zeitgeber halten den Prozess nicht am Leben (`unref`).
 * Nicht beim Bauen (dort gibt es keine Datenbank) und nicht in den Unit-Tests (die rufen
 * `runMaintenance()` selbst auf). Gibt zurück, ob jetzt Zeitgeber laufen.
 */
export function startMaintenance(): boolean {
  if (process.env.NEXT_PHASE === "phase-production-build" || process.env.VITEST) return false;
  if (store.timers) return true;
  const first = setTimeout(() => void runMaintenance(), FIRST_RUN_AFTER_MS);
  const hourly = setInterval(() => void runMaintenance(), HOUR);
  first.unref();
  hourly.unref();
  store.timers = { first, hourly };
  return true;
}
