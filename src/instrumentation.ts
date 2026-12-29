/**
 * Läuft einmal je Serverprozess, bevor die erste Anfrage beantwortet wird (Next.js:
 * „instrumentation“). Hier steht, was beim Start zu erledigen ist – jeweils ein kurzer Aufruf.
 *
 * Nicht in der Edge-Laufzeit (dort gibt es keine Datenbank) und nicht während `next build`:
 * beim Bauen gibt es weder die Einstellungen des Betreibers noch eine Datenbank.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;

  // Aufnahmen gehen mit `Content-Length` hinaus (Safari braucht die Länge zum Springen).
  const { installMediaContentLength } = await import("@/server/media/content-length");
  installMediaContentLength();

  // Was an der Einrichtung fehlt, steht einmal deutlich im Protokoll (und oben unter /admin).
  // Dazu gehört, ob ffmpeg da ist: ohne das Programm gibt es keine Audio- und Videoaufnahmen.
  const { ffmpegAvailable } = await import("@/server/media/ffmpeg");
  await ffmpegAvailable();
  const { configurationWarnings } = await import("@/server/startup");
  for (const warning of configurationWarnings()) console.warn(`[Einrichtung] ${warning}`);

  // Ist ein Schlüssel für die KI eingetragen: einmal nachfragen, ob der Anbieter ihn und das Modell
  // annimmt (kostet nichts). Darauf wartet der Start nicht; ein Fehler steht im Protokoll und oben
  // unter /admin – sonst erführe der Betreiber erst von Mitgliedern, dass die KI nicht geht.
  const { checkAiSetup } = await import("@/server/ai/provider");
  void checkAiSetup().catch(() => undefined);

  // Moderationsrechte mit ADMIN_EMAILS abgleichen: wer nicht mehr eingetragen ist, verliert sie
  // jetzt. Scheitert das, startet der Server nicht – sonst behielte jemand Rechte, die ihm der
  // Betreiber gerade entzogen hat. Die Ursache steht dann in dieser einen Zeile.
  try {
    const { syncAllRoles } = await import("@/server/auth/accounts");
    const { promoted, demoted } = await withRetries(() => syncAllRoles());
    if (promoted + demoted > 0) console.info(JSON.stringify({ level: "info", msg: "roles.synced", promoted, demoted }));
  } catch (error) {
    console.error(JSON.stringify({ level: "error", msg: "roles.sync_failed", message: error instanceof Error ? error.message : String(error) }));
    // Im Betrieb endet der Prozess. Bliebe er nach dem Fehler am Leben, beantwortete er jede Anfrage
    // mit einem Fehler, bis jemand von Hand neu startet; ein beendeter Prozess wird von selbst neu
    // gestartet (compose.yaml: `restart: unless-stopped`) und versucht es dann noch einmal.
    const { stopAfterFailedStart } = await import("@/server/startup");
    stopAfterFailedStart();
    throw error;
  }

  // Hausarbeit: kurz nach dem Start und dann stündlich löschen, was abgelaufen ist (nie geteilte
  // Aufnahmen nach 24 Stunden, abgelaufene Sitzungen und Links, alte Einträge der Anwesenheit,
  // Zeilen im Verbrauchsbuch der KI nach 24 Stunden).
  const { startMaintenance } = await import("@/server/maintenance");
  startMaintenance();
}

const START_ATTEMPTS = 3;
const START_PAUSE_MS = 1000;

/**
 * Versucht eine Arbeit beim Start bis zu dreimal, mit einer Sekunde Pause: Hält ein anderer Prozess
 * die Datenbank länger gesperrt, als ein einzelner Versuch wartet (fünf Sekunden), ist das meist
 * beim nächsten vorbei.
 */
async function withRetries<T>(work: () => T): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return work();
    } catch (error) {
      if (attempt >= START_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, START_PAUSE_MS));
    }
  }
}
