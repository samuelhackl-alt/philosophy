import { execFileSync } from "node:child_process";

import type { BrowserContext, Page } from "@playwright/test";

/**
 * Gemeinsame Hilfen für die Browser-Tests. Jeder Test legt seine eigenen Konten an (eindeutige
 * Namen), damit Tests einander nicht stören und in beliebiger Reihenfolge laufen können.
 */

/** Ordner der Datenbank, gegen die der getestete Server läuft (siehe playwright.config.ts). */
export const dataDir = process.env.E2E_DATA_DIR ?? ".e2e-data";

let counter = 0;

/** Eindeutiger Benutzername, z. B. „helene_k3x9a1“ (höchstens 24 Zeichen, nur a–z, 0–9, _). */
export function uniqueName(prefix = "test"): string {
  counter += 1;
  const random = Math.random().toString(36).slice(2, 7);
  return `${prefix.slice(0, 12)}_${random}${counter}`.toLowerCase();
}

function runScript(script: string, args: string[]): string {
  return execFileSync("npx", ["tsx", "--conditions=react-server", script, ...args], {
    env: { ...process.env, DATA_DIR: dataDir, NODE_ENV: "development" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * Meldet den Browser als Mitglied an, ohne durch das Anmeldeformular zu gehen: legt das Konto an
 * (falls nötig) und setzt das Sitzungs-Cookie. Für alles, was nicht die Anmeldung selbst prüft.
 */
export async function signInAs(context: BrowserContext, username: string, options: { admin?: boolean } = {}): Promise<void> {
  const output = runScript("scripts/dev-session.ts", [username, ...(options.admin ? ["--admin"] : [])]).trim();
  const [name, ...rest] = output.split("=");
  const value = rest.join("=");
  if (!name || !value) throw new Error(`Unerwartete Ausgabe von dev-session: ${output}`);
  const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4500";
  await context.addCookies([{ name, value, url: baseURL, httpOnly: true, sameSite: "Lax" }]);
}

/** Spielt die Beispielinhalte ein (fiktive Köpfe, Thinkles, Essays). Mehrfaches Aufrufen schadet nicht. */
export function seedDemoContent(): void {
  runScript("scripts/seed.ts", []);
}

/** Sammelt Fehler aus der Browser-Konsole und Verstöße gegen die Content-Security-Policy. */
export function watchForProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`Fehler auf der Seite: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`Konsole: ${message.text()}`);
  });
  return problems;
}
