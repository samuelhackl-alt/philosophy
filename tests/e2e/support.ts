import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import type { BrowserContext, Locator, Page, Route } from "@playwright/test";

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

/**
 * Der Auslöser des Kontomenüs, der gerade zu sehen ist: am Telefon das Profilbild in der oberen
 * Leiste (heißt „Konto von <Name>“), am Mac die Zeile mit dem Namen unten in der Navigation (heißt
 * so, wie sie aussieht: „<Name> Konto und Darstellung“).
 */
export function accountMenu(page: Page): Locator {
  return page.locator("summary[aria-label^='Konto von']:visible, .rail__foot summary:visible").first();
}

/** Spielt die Beispielinhalte ein (fiktive Köpfe, Thinkles, Essays). Mehrfaches Aufrufen schadet nicht. */
export function seedDemoContent(): void {
  runScript("scripts/seed.ts", []);
}

/**
 * Legt ein langes Gespräch direkt in der Datenbank des getesteten Servers an: eine Thinkle von
 * `author` und `replies` Antworten von `replier` darauf („Antwort 1 von …“ ist die älteste). Die
 * Konten entstehen dabei, falls es sie noch nicht gibt.
 */
export function insertConversation(options: { author: string; replier: string; replies: number }): { rootId: string; replyIds: string[] } {
  return JSON.parse(runScript("tests/e2e/fixtures.ts", ["conversation", options.author, options.replier, String(options.replies)])) as { rootId: string; replyIds: string[] };
}

/**
 * Legt `count` neue Konten an, die `username` folgen (`folgende`) oder denen `username` folgt
 * (`folgt`). Gibt ihre Benutzernamen in der Reihenfolge der Liste zurück: wer zuletzt dazukam, zuerst.
 */
export function insertFollows(username: string, side: "folgende" | "folgt", count: number): string[] {
  return (JSON.parse(runScript("tests/e2e/fixtures.ts", ["follows", username, side, String(count)])) as { usernames: string[] }).usernames;
}

/**
 * Der Pfad des Links aus einer E-Mail der Plattform. Beim Entwickeln zeigt die Seite den Link als
 * Hilfe an (`data-testid="dev-link"`). Im Betrieb erscheint er dort nie; ohne Mailversand steht die
 * Nachricht dann nur im Protokoll des Servers. Läuft der Test gegen ein fertiges Paket, liest er
 * sie dort: `E2E_SERVER_LOG=<Datei mit der Ausgabe des Servers>`.
 *
 * `count`: die wievielte Nachricht mit einem solchen Link an diese Adresse gemeint ist (Standard 1).
 */
export async function mailLink(page: Page, options: { to: string; contains: string; count?: number }): Promise<string> {
  const logFile = process.env.E2E_SERVER_LOG;
  if (!logFile) {
    const href = await page.getByTestId("dev-link").getAttribute("href");
    if (!href?.includes(options.contains)) throw new Error(`Unerwarteter Link aus der E-Mail: ${href}`);
    return new URL(href, page.url()).pathname;
  }
  const wanted = options.count ?? 1;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const links = readFileSync(logFile, "utf8")
      .split("[E-Mail nicht versendet")
      .filter((mail) => mail.includes(`An: ${options.to}\n`))
      .flatMap((mail) => mail.match(/https?:\/\/\S+/g) ?? [])
      .filter((url) => url.includes(options.contains));
    const link = links[wanted - 1];
    if (link) return new URL(link).pathname;
    await page.waitForTimeout(250);
  }
  throw new Error(`Keine E-Mail an ${options.to} mit einem Link auf ${options.contains} im Protokoll gefunden.`);
}

/** Die Meldung eines Formulars, dessen Absenden den Server nicht erreicht hat. */
export const CONNECTION_FAILED = "Das hat gerade nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.";

function isServerAction(request: { method(): string; headers(): Record<string, string> }): boolean {
  return request.method() === "POST" && Boolean(request.headers()["next-action"]);
}

/**
 * Tut so, als sei inzwischen eine neue Version eingespielt: Jede Server Action dieser Seite trägt
 * ab jetzt eine Kennung, die der Server nicht kennt – er antwortet wie nach einem Release mit 409.
 * Der Rückgabewert stellt den alten Zustand wieder her.
 */
export async function makeActionsStale(page: Page): Promise<() => Promise<void>> {
  const handler = async (route: Route) => {
    const request = route.request();
    if (!isServerAction(request)) return route.continue();
    return route.continue({ headers: { ...request.headers(), "next-action": `40${"ab".repeat(20)}` } });
  };
  await page.route("**/*", handler);
  return () => page.unroute("**/*", handler);
}

/** Hält jede Server Action dieser Seite `ms` Millisekunden auf – so lässt sich sehen, was währenddessen gilt. */
export async function slowActions(page: Page, ms: number): Promise<() => Promise<void>> {
  const handler = async (route: Route) => {
    if (isServerAction(route.request())) await new Promise((resolve) => setTimeout(resolve, ms));
    return route.continue();
  };
  await page.route("**/*", handler);
  return () => page.unroute("**/*", handler);
}

/** Fehler der Konsole ohne das, was ein Test ohne Netz und mit veralteter Seite selbst auslöst. */
export function withoutConnectionNoise(problems: string[]): string[] {
  return problems.filter((problem) => !/ERR_INTERNET_DISCONNECTED|ERR_FAILED|status of 409|Failed to fetch/.test(problem));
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
