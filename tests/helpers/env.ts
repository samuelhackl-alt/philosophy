import { vi } from "vitest";

/**
 * Lädt die Module neu, als liefe der Server mit diesen Einstellungen (z. B. mit APP_ORIGIN). Die
 * Datenbank bleibt dieselbe; innerhalb von `run` müssen die Module frisch importiert werden
 * (`await import(…)`), sonst gelten die Einstellungen der Testdatei.
 */
export async function withEnv<T>(vars: Record<string, string | undefined>, run: () => Promise<T>): Promise<T> {
  vi.resetModules();
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
  try {
    return await run();
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
}
