/**
 * Browser-Tests gegen das fertige Paket – so, wie es später auf dem Server läuft.
 *
 *   npm run test:e2e:paket                                        alle Tests, beide Profile
 *   npm run test:e2e:paket -- tests/e2e/konto.spec.ts             eine Datei
 *   npm run test:e2e:paket -- -g "Konto erstellen" --project iphone
 *
 * Alles hinter `--` geht unverändert an Playwright.
 *
 * Was das Skript tut:
 *   1. baut die Plattform (`next build`) in den eigenen Ordner `.next-paket`,
 *   2. legt das Paket zusammen wie das Dockerfile (Server, Skripte der Seiten, public/, Migrationen,
 *      Sicherungsskript) – in einem neuen Ordner im Temp-Verzeichnis,
 *   3. startet es dort auf einem freien Port mit einer leeren Datenbank und wartet auf /api/health,
 *   4. lässt Playwright dagegen laufen,
 *   5. stoppt den Server wieder – auch nach einem Fehler oder Strg+C – und endet mit dem Ergebnis von Playwright
 *      (0 = alles grün).
 *
 * `npm run dev` darf dabei weiterlaufen: Das Skript fasst weder `data/` noch `.next` an. Nur zwei Läufe dieses
 * Skripts zugleich gehen nicht (sie teilen sich `.next-paket`).
 *
 * Der Server des Testlaufs kennt nur, was hier steht: keinen Mailserver (Links aus E-Mails stehen in seinem
 * Protokoll), keine echte KI (AI_PROVIDER=mock), keine Betreiberangaben. Aus der eigenen Umgebung und aus
 * `.env.local` kommt nichts mit – ein Testlauf verschickt keine E-Mails und kostet nichts.
 *
 * Nach einem fehlgeschlagenen Lauf bleibt der Ordner mit dem Protokoll des Servers stehen; sein Pfad steht
 * am Ende der Ausgabe. Nach einem grünen Lauf wird er entfernt.
 *
 * Einfaches `node`, keine weiteren Werkzeuge.
 */
import { spawn } from "node:child_process";
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = ".next-paket";
const playwrightArgs = process.argv.slice(2);

const workDir = mkdtempSync(path.join(tmpdir(), "thinkle-paket-"));
const appDir = path.join(workDir, "app");
const dataDir = path.join(workDir, "data");
const serverLog = path.join(workDir, "server.log");
const buildLog = path.join(workDir, "build.log");

/** Was gerade läuft und beim Ende gestoppt werden muss. */
let server = null;
let running = null;
let interrupted = false;

function say(text) {
  console.log(`[paket] ${text}`);
}

/** Nach Strg+C geht es nicht mit dem nächsten Schritt weiter. */
function stopIfInterrupted() {
  if (interrupted) throw new Error("Abgebrochen.");
}

/** Startet ein Programm und wartet auf sein Ende. Liefert den Exit-Code (ein Signal zählt als 1). */
function run(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    running = child;
    child.on("error", reject);
    child.on("exit", (code) => {
      if (running === child) running = null;
      resolve(code ?? 1);
    });
  });
}

/** Ein Port, der gerade frei ist: das Betriebssystem sucht ihn aus. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Die Umgebung für Server und Bau: nur das Nötige des Systems, keine Schlüssel und Adressen aus der eigenen Umgebung. */
function plainEnv(extra) {
  const env = {};
  for (const name of ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "SystemRoot", "USERPROFILE"]) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return { ...env, NEXT_TELEMETRY_DISABLED: "1", ...extra };
}

/** Baut in den eigenen Ordner. `next build` trägt dabei Zeilen in tsconfig.json und next-env.d.ts ein – danach steht dort wieder der alte Inhalt. */
async function build() {
  say(`Baue das Paket (next build nach ${DIST}) …`);
  const touched = ["tsconfig.json", "next-env.d.ts"].map((name) => {
    const file = path.join(repo, name);
    return { file, before: existsSync(file) ? readFileSync(file) : null };
  });
  rmSync(path.join(repo, DIST), { recursive: true, force: true });
  const log = openSync(buildLog, "w");
  let code;
  try {
    code = await run(process.execPath, [path.join(repo, "node_modules/next/dist/bin/next"), "build"], {
      cwd: repo,
      env: { ...process.env, NEXT_DIST_DIR: DIST, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", log, log],
    });
  } finally {
    closeSync(log);
    for (const { file, before } of touched) {
      if (before !== null && !before.equals(readFileSync(file))) writeFileSync(file, before);
    }
  }
  stopIfInterrupted();
  if (code !== 0) {
    process.stderr.write(readFileSync(buildLog, "utf8").split("\n").slice(-40).join("\n") + "\n");
    throw new Error("Der Bau ist fehlgeschlagen (Ausgabe oben).");
  }
}

/** Legt das Paket zusammen wie die dritte Stufe des Dockerfile. */
function assemble() {
  const dist = path.join(repo, DIST);
  cpSync(path.join(dist, "standalone"), appDir, { recursive: true, verbatimSymlinks: true });
  cpSync(path.join(dist, "static"), path.join(appDir, DIST, "static"), { recursive: true });
  cpSync(path.join(repo, "public"), path.join(appDir, "public"), { recursive: true });
  cpSync(path.join(repo, "drizzle"), path.join(appDir, "drizzle"), { recursive: true });
  mkdirSync(path.join(appDir, "scripts"), { recursive: true });
  cpSync(path.join(repo, "scripts/backup.mjs"), path.join(appDir, "scripts/backup.mjs"));
  // Falls im Projekt eine .env oder .env.production liegt: Next.js legt sie ins Paket. Der Testlauf soll sie nicht lesen.
  for (const name of [".env", ".env.production"]) rmSync(path.join(appDir, name), { force: true });
}

async function startServer(port, origin) {
  mkdirSync(dataDir, { recursive: true });
  const log = openSync(serverLog, "w");
  server = spawn(process.execPath, ["server.js"], {
    cwd: appDir,
    env: plainEnv({
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      DATA_DIR: dataDir,
      APP_ORIGIN: origin,
      AI_PROVIDER: "mock",
      ADMIN_EMAILS: "chefin@example.org",
      // Nur für den Testlauf: Sitzungs-Cookie auch ohne HTTPS, Links aus E-Mails ins Protokoll.
      SESSION_COOKIE_INSECURE: "1",
      MAIL_LOG_LINKS: "1",
    }),
    stdio: ["ignore", log, log],
  });
  closeSync(log);
  let exited = false;
  server.on("exit", () => {
    exited = true;
  });
  server.on("error", () => {
    exited = true;
  });

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    stopIfInterrupted();
    if (exited) break;
    try {
      const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(2_000) });
      await response.arrayBuffer();
      if (response.ok) return;
    } catch {
      // noch nicht bereit
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  process.stderr.write(readFileSync(serverLog, "utf8").split("\n").slice(-30).join("\n") + "\n");
  throw new Error(exited ? "Der Server hat sich gleich wieder beendet (sein Protokoll steht oben)." : "Der Server antwortet nicht auf /api/health.");
}

/** Stoppt den Server, den dieses Skript gestartet hat – und nur den. */
async function stopServer() {
  const child = server;
  server = null;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
  await gone;
  clearTimeout(timer);
}

async function main() {
  await build();
  stopIfInterrupted();
  assemble();
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  say(`Starte das Paket auf ${origin} (leere Datenbank in ${dataDir}) …`);
  await startServer(port, origin);
  stopIfInterrupted();
  say("Der Server läuft. Playwright beginnt.");
  return run(process.execPath, [path.join(repo, "node_modules/@playwright/test/cli.js"), "test", "--trace", "off", ...playwrightArgs], {
    cwd: repo,
    env: { ...process.env, E2E_BASE_URL: origin, E2E_DATA_DIR: dataDir, E2E_SERVER_LOG: serverLog },
    stdio: "inherit",
  });
}

// Strg+C, „kill“ oder ein geschlossenes Terminal: erst aufräumen, dann gehen.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    if (interrupted) return;
    interrupted = true;
    running?.kill("SIGTERM");
  });
}
// Letztes Netz, falls das Skript auf anderem Weg endet: der Server bleibt nie zurück.
process.on("exit", () => {
  if (server && server.exitCode === null && server.signalCode === null) server.kill("SIGKILL");
});

let exitCode = 1;
try {
  exitCode = await main();
} catch (error) {
  console.error(`[paket] ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await stopServer();
}
if (interrupted) exitCode = 130;
if (exitCode === 0) {
  rmSync(workDir, { recursive: true, force: true });
  say("Alles grün. Der Server ist gestoppt, der Testordner entfernt.");
} else {
  say(`Der Server ist gestoppt. Sein Protokoll: ${serverLog}`);
}
process.exit(exitCode);
