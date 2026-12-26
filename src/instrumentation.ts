/**
 * Läuft einmal je Serverprozess, bevor die erste Anfrage beantwortet wird (Next.js:
 * „instrumentation“). Hier steht, was beim Start zu erledigen ist – jeweils ein kurzer Aufruf.
 *
 * Nicht in der Edge-Laufzeit (dort gibt es keine Datenbank) und nicht während `next build`:
 * beim Bauen gibt es weder die Einstellungen des Betreibers noch eine Datenbank.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;

  // Was an der Einrichtung fehlt, steht einmal deutlich im Protokoll (und oben unter /admin).
  const { configurationWarnings } = await import("@/server/startup");
  for (const warning of configurationWarnings()) console.warn(`[Einrichtung] ${warning}`);

  // Moderationsrechte mit ADMIN_EMAILS abgleichen: wer nicht mehr eingetragen ist, verliert sie
  // jetzt. Scheitert das, startet der Server nicht – sonst behielte jemand Rechte, die ihm der
  // Betreiber gerade entzogen hat. Die Ursache steht dann in dieser einen Zeile.
  try {
    const { syncAllRoles } = await import("@/server/auth/accounts");
    const { promoted, demoted } = syncAllRoles();
    if (promoted + demoted > 0) console.info(JSON.stringify({ level: "info", msg: "roles.synced", promoted, demoted }));
  } catch (error) {
    console.error(JSON.stringify({ level: "error", msg: "roles.sync_failed", message: error instanceof Error ? error.message : String(error) }));
    throw error;
  }
}
