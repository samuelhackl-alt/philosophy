/**
 * Sicherung von Thinkle: die Datenbank und der Ordner mit den Aufnahmen – auch während der
 * Server läuft.
 *
 *   npm run backup                              Ordner ./backups/thinkle-<Zeitpunkt>/
 *   npm run backup -- <Zielordner>              Ordner <Zielordner>/thinkle-<Zeitpunkt>/
 *   node scripts/backup.mjs --tar > datei.tar   dasselbe als ein Archiv (so im Docker-Paket)
 *
 *   node scripts/backup.mjs --restore <Ordner einer Sicherung>
 *   node scripts/backup.mjs --restore-tar < datei.tar
 *   … --trotzdem                                auch einspielen, wenn Dateien von Aufnahmen fehlen
 *
 * Im Docker-Paket (compose.yaml), jeweils mit -T, damit Docker das Archiv unverändert durchreicht:
 *   docker compose exec -T thinkle node scripts/backup.mjs --tar > thinkle-sicherung.tar
 *   docker compose stop thinkle
 *   docker compose run --rm -T thinkle node scripts/backup.mjs --restore-tar < thinkle-sicherung.tar
 *   docker compose up -d
 *
 * Warum ein Skript und nicht einfach „Datei kopieren“: Die Datenbank arbeitet im WAL-Modus. Was
 * zuletzt geschrieben wurde, steht dann nicht in thinkle.db, sondern in thinkle.db-wal daneben –
 * eine Kopie der einen Datei wäre unvollständig oder in sich widersprüchlich. Die Sicherung von
 * SQLite (hier über better-sqlite3) liest einen in sich stimmigen Stand und stört den laufenden
 * Server nicht.
 *
 * Eine Sicherung besteht aus `thinkle.db` (eine einzelne, vollständige Datei) und `media/`.
 *
 * Wiederherstellen nur bei gestopptem Server: Läuft er noch, bricht das Skript ab – er schriebe sonst
 * weiter in den alten Stand, und alles seit dem Wiederherstellen wäre beim nächsten Neustart weg.
 * Der bisherige Stand wird nicht gelöscht, sondern im Datenordner nach
 * `vor-wiederherstellung-<Zeitpunkt>/` verschoben. Zurück zu ihm geht es mit `--restore <dieser Ordner>`.
 * Eine Sicherung, in der Aufnahmen von Beiträgen fehlen (abgebrochene Übertragung), wird abgelehnt.
 *
 * Der Datenordner ist DATA_DIR (wie beim Server; ohne Angabe ./data). Dieses Skript läuft mit
 * einfachem `node` ohne weitere Werkzeuge, damit es auch im ausgelieferten Paket funktioniert.
 * Meldungen gehen nach stderr – bei `--tar` gehört stdout allein dem Archiv.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";

import Database from "better-sqlite3";

const DB_FILE = "thinkle.db";
const MEDIA_DIR = "media";
/** Unfertige Dateien (Upload oder Umwandlung, siehe src/server/media/keys.ts) gehören in keine Sicherung. */
const PART_SUFFIX = ".part";

class BackupError extends Error {}

const say = (line) => process.stderr.write(`${line}\n`);

/**
 * Derselbe Ordner wie beim Server. Der liest DATA_DIR beim Entwickeln auch aus .env.local bzw. .env
 * (Next.js lädt diese Dateien); deshalb sieht das Skript dort nach, wenn die Umgebung nichts sagt.
 */
function dataDir() {
  let value = process.env.DATA_DIR?.trim();
  for (const file of [".env.local", ".env"]) {
    if (value) break;
    try {
      value = parseEnv(readFileSync(path.resolve(file), "utf8")).DATA_DIR?.trim();
    } catch {
      // Datei fehlt oder ist nicht lesbar: weiter mit der nächsten.
    }
  }
  return path.resolve(value || "./data");
}

function stamp(now = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}_${two(now.getHours())}-${two(now.getMinutes())}-${two(now.getSeconds())}`;
}

const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;

/**
 * Schreibt einen in sich stimmigen Stand der Datenbank nach `target`. Alle Seiten gehen in einem
 * Schritt hinüber: Schriebe der Server zwischen zwei Schritten, finge SQLite die Sicherung jedes
 * Mal von vorn an – auf einer belebten Plattform würde sie nie fertig.
 */
async function snapshotDatabase(source, target) {
  if (!existsSync(source)) {
    throw new BackupError(`Hier liegt keine Datenbank: ${source}\nStimmt der Datenordner? Er steht in der Umgebungsvariable DATA_DIR.`);
  }
  const db = new Database(source, { fileMustExist: true, timeout: 10_000 });
  try {
    await db.backup(target, { progress: () => 0x7fffffff });
  } finally {
    db.close();
  }
  checkDatabase(target);
}

/**
 * Prüft, dass die Datei eine unbeschädigte Datenbank von Thinkle ist. Lässt keine Nebendateien zurück.
 * `inspect(db)` liest bei Bedarf noch etwas aus der geprüften Datenbank, solange sie offen ist.
 */
function checkDatabase(file, inspect) {
  let db;
  try {
    db = new Database(file, { fileMustExist: true });
    // Liegt eine -wal-Datei daneben (ein kopierter Datenordner statt einer Sicherung), gehört ihr Inhalt dazu:
    // in die eine Datei übernehmen, bevor die Nebendateien wegfallen.
    db.pragma("wal_checkpoint(TRUNCATE)");
    const check = db.pragma("quick_check", { simple: true });
    if (check !== "ok") throw new BackupError(`Die Datenbank in der Sicherung ist beschädigt (${String(check)}).`);
    const users = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
    if (!users) throw new BackupError("Die Datei ist keine Datenbank dieser Plattform (die Tabelle der Konten fehlt).");
    inspect?.(db);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError(`Die Datenbank in der Sicherung lässt sich nicht lesen: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    db?.close();
  }
  // Beim Schließen räumt SQLite die Nebendateien weg; bleibt doch eine liegen, gehört sie nicht dazu.
  for (const suffix of ["-wal", "-shm"]) rmSync(file + suffix, { force: true });
}

/** Kopiert die Aufnahmen. Eine Datei, die währenddessen gelöscht wird, ist kein Fehler. */
function copyMedia(from, to) {
  if (!existsSync(from)) return 0;
  mkdirSync(to, { recursive: true });
  let copied = 0;
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name.endsWith(PART_SUFFIX)) continue;
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) {
      copied += copyMedia(source, target);
    } else if (entry.isFile()) {
      try {
        copyFileSync(source, target);
        copied += 1;
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    }
  }
  return copied;
}

function countMedia(dir) {
  if (!existsSync(dir)) return 0;
  return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.endsWith(PART_SUFFIX)).length;
}

function requireTar() {
  const probe = spawnSync("tar", ["--version"], { stdio: "ignore" });
  if (probe.error || probe.status !== 0) throw new BackupError("Das Programm „tar“ fehlt. Ohne es geht nur die Sicherung in einen Ordner (ohne --tar).");
}

/* ─────────────────────────────── Sichern ─────────────────────────────── */

async function backupToFolder(data, targetRoot) {
  const folder = path.join(path.resolve(targetRoot), `thinkle-${stamp()}`);
  try {
    mkdirSync(folder, { recursive: true });
  } catch (error) {
    throw new BackupError(
      `Der Zielordner lässt sich nicht anlegen: ${folder} (${error?.code ?? error})\nIm Docker-Paket geht die Sicherung als Archiv nach draußen: node scripts/backup.mjs --tar > datei.tar`,
    );
  }
  try {
    // Erst die Datenbank, dann die Aufnahmen: so fehlt höchstens eine Datei, die inzwischen ohnehin gelöscht wurde.
    await snapshotDatabase(path.join(data, DB_FILE), path.join(folder, DB_FILE));
    const recordings = copyMedia(path.join(data, MEDIA_DIR), path.join(folder, MEDIA_DIR));
    say(`Sicherung fertig: ${folder}`);
    say(`Datenbank ${megabytes(statSync(path.join(folder, DB_FILE)).size)}, ${recordings} Dateien mit Aufnahmen.`);
  } catch (error) {
    // Eine halbe Sicherung sähe aus wie eine ganze.
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
}

async function backupToTar(data) {
  if (process.stdout.isTTY) {
    throw new BackupError(
      "Das Archiv käme auf den Bildschirm. Leite die Ausgabe in eine Datei um: node scripts/backup.mjs --tar > datei.tar\nMit Docker gehört ein -T dazu: docker compose exec -T thinkle node scripts/backup.mjs --tar > datei.tar",
    );
  }
  requireTar();
  const scratch = mkdtempSync(path.join(tmpdir(), "thinkle-sicherung-"));
  try {
    await snapshotDatabase(path.join(data, DB_FILE), path.join(scratch, DB_FILE));
    const args = ["-cf", "-", `--exclude=*${PART_SUFFIX}`, "-C", scratch, DB_FILE];
    const media = path.join(data, MEDIA_DIR);
    if (existsSync(media)) args.push("-C", data, MEDIA_DIR);
    const recordings = countMedia(media);
    const result = spawnSync("tar", args, { stdio: ["ignore", "inherit", "inherit"] });
    // 1 heißt bei tar: Eine Datei hat sich beim Lesen geändert oder ist verschwunden – das Archiv ist trotzdem vollständig.
    if (result.error || (result.status !== 0 && result.status !== 1)) {
      throw new BackupError(`Das Archiv konnte nicht geschrieben werden (tar: ${result.error?.message ?? `Ende mit ${result.status}`}). Die Datei ist unbrauchbar – bitte löschen.`);
    }
    say(`Sicherung fertig: Datenbank ${megabytes(statSync(path.join(scratch, DB_FILE)).size)}, ${recordings} Dateien mit Aufnahmen.`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/* ─────────────────────────── Wiederherstellen ─────────────────────────── */

/**
 * Bricht ab, solange ein anderer Prozess – der Server – die Datenbank offen hat. Der liefe nach dem
 * Tausch auf den beiseitegelegten Dateien weiter: Er zeigte den alten Stand, nähme weiter Beiträge
 * an, und beim nächsten Neustart wären sie weg.
 *
 * Wer eine Datenbank im WAL-Modus offen hat, hält eine Lesesperre auf der Datei. Der exklusive
 * Zugriff scheitert dann sofort mit SQLITE_BUSY (auch zwischen zwei Containern am selben Volume:
 * die Sperre hängt an der Datei). Gelingt er, ist niemand sonst da; beim Schließen übernimmt SQLite,
 * was noch in thinkle.db-wal stand, in die eine Datei – am Inhalt ändert das nichts.
 */
function assertNotInUse(file) {
  if (!existsSync(file)) return;
  let db;
  try {
    db = new Database(file, { fileMustExist: true, timeout: 0 });
    db.pragma("locking_mode = EXCLUSIVE");
    // Erst der erste Zugriff nimmt die Sperre.
    db.prepare("SELECT count(*) FROM sqlite_master").get();
  } catch (error) {
    if (error?.code?.startsWith?.("SQLITE_BUSY")) {
      throw new BackupError(
        "Der Server läuft noch und benutzt die Datenbank. Bitte zuerst stoppen (mit Docker: docker compose stop thinkle), dann noch einmal wiederherstellen. Es wurde nichts verändert.",
      );
    }
    // Jeder andere Fehler (eine beschädigte Datei – oft der Grund fürs Wiederherstellen) hält nicht auf.
  } finally {
    try {
      db?.close();
    } catch {
      // Eine beschädigte Datei lässt sich auch nicht sauber schließen; sie wandert gleich beiseite.
    }
  }
}

/**
 * Aufnahmen, die ein Beitrag benutzt und deren Datei (oder Standbild) in `mediaDir` fehlt. So fällt
 * ein Archiv auf, das unterwegs abgeschnitten wurde: tar meldet ein fehlendes Ende nicht, wenn die
 * Datei genau zwischen zwei Einträgen aufhört. Nie geteilte und gescheiterte Aufnahmen zählen nicht.
 */
function missingRecordings(db, mediaDir) {
  let rows;
  try {
    rows = db
      .prepare("SELECT storage_key AS file, poster_key AS poster FROM media WHERE status = 'ready' AND id IN (SELECT media_id FROM posts WHERE media_id IS NOT NULL)")
      .all();
  } catch {
    // Ein Stand, der diese Tabellen noch nicht so kennt: nichts zu prüfen.
    return { missing: 0, total: 0 };
  }
  const present = new Set(existsSync(mediaDir) ? readdirSync(mediaDir) : []);
  const missing = rows.filter((row) => [row.file, row.poster].some((key) => key && !present.has(key))).length;
  return { missing, total: rows.length };
}

/**
 * Legt die Sicherung zuerst in einen Ordner im Datenordner (`fill`), prüft sie dort und tauscht
 * erst dann: Was bisher da war, wandert nach `vor-wiederherstellung-<Zeitpunkt>/`. Geht vor dem
 * Tausch etwas schief, ist am bisherigen Stand nichts verändert.
 *
 * `flag` ist die Angabe, mit der das Skript gerufen wurde (`--restore` oder `--restore-tar`); mit
 * `force` (`--trotzdem`) wird auch eine Sicherung eingespielt, in der Aufnahmen fehlen.
 */
function restore(data, fill, origin, { flag, force }) {
  mkdirSync(data, { recursive: true });
  const current = path.join(data, DB_FILE);
  // Gleich am Anfang: sonst entpackte das Skript erst alles, um dann abzubrechen.
  assertNotInUse(current);
  const moment = stamp();
  const staging = path.join(data, `.wiederherstellung-${moment}`);
  mkdirSync(staging);
  try {
    fill(staging);
    const staged = path.join(staging, DB_FILE);
    if (!existsSync(staged)) throw new BackupError(`In der Sicherung fehlt die Datei ${DB_FILE}. Ist es eine Sicherung dieser Plattform, und ist sie vollständig?`);
    let recordings = { missing: 0, total: 0 };
    checkDatabase(staged, (db) => {
      recordings = missingRecordings(db, path.join(staging, MEDIA_DIR));
    });
    if (recordings.missing > 0) {
      const gap = `In der Sicherung ${recordings.missing === 1 ? "fehlt" : "fehlen"} ${recordings.missing} von ${recordings.total} Aufnahmen, die zu Beiträgen gehören`;
      if (!force) {
        throw new BackupError(
          `${gap} – ist die Datei vollständig? Es wurde nichts verändert.\nGibt es keine vollständigere Sicherung: denselben Befehl noch einmal ausführen, mit --trotzdem direkt hinter ${flag}. Die betroffenen Beiträge bleiben dann ohne Aufnahme.`,
        );
      }
      say(`Achtung: ${gap}. Diese Beiträge bleiben ohne Aufnahme.`);
    }

    // Noch einmal unmittelbar vor dem Tausch: Das Entpacken kann Minuten gedauert haben.
    assertNotInUse(current);
    // Zur alten Datenbank gehören ihre Nebendateien: blieben sie liegen, läse SQLite sie zur neuen dazu.
    const previous = [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`, MEDIA_DIR].filter((name) => existsSync(path.join(data, name)));
    let aside = null;
    if (previous.length > 0) {
      aside = path.join(data, `vor-wiederherstellung-${moment}`);
      mkdirSync(aside);
      for (const name of previous) renameSync(path.join(data, name), path.join(aside, name));
    }
    renameSync(staged, path.join(data, DB_FILE));
    const files = countMedia(path.join(staging, MEDIA_DIR));
    if (existsSync(path.join(staging, MEDIA_DIR))) renameSync(path.join(staging, MEDIA_DIR), path.join(data, MEDIA_DIR));

    say(`Wiederhergestellt aus ${origin}: Datenbank und ${files} Dateien mit Aufnahmen liegen in ${data}.`);
    if (aside) say(`Der bisherige Stand wurde nicht gelöscht. Er liegt in ${aside} – lösche den Ordner, wenn alles stimmt.`);
    say("Jetzt den Server wieder starten.");
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function restoreFromFolder(data, folder, force) {
  const source = path.resolve(folder);
  if (!existsSync(path.join(source, DB_FILE))) {
    throw new BackupError(`In ${source} liegt keine ${DB_FILE}. Gib den Ordner einer Sicherung an (er heißt thinkle-<Zeitpunkt>).`);
  }
  restore(
    data,
    (staging) => {
      copyFileSync(path.join(source, DB_FILE), path.join(staging, DB_FILE));
      // Ein Datenordner statt einer Sicherung (etwa vor-wiederherstellung-…): Was dort zuletzt geschrieben
      // wurde, kann noch in der Nebendatei stehen. Die Prüfung übernimmt es in die eine Datei.
      const wal = path.join(source, `${DB_FILE}-wal`);
      if (existsSync(wal)) copyFileSync(wal, path.join(staging, `${DB_FILE}-wal`));
      copyMedia(path.join(source, MEDIA_DIR), path.join(staging, MEDIA_DIR));
    },
    source,
    { flag: "--restore", force },
  );
}

function restoreFromTar(data, force) {
  if (process.stdin.isTTY) {
    throw new BackupError(
      "Das Archiv fehlt. Gib es dem Skript als Eingabe: node scripts/backup.mjs --restore-tar < datei.tar\nMit Docker gehört ein -T dazu: docker compose run --rm -T thinkle node scripts/backup.mjs --restore-tar < datei.tar",
    );
  }
  requireTar();
  restore(
    data,
    (staging) => {
      const result = spawnSync("tar", ["-xf", "-", "-C", staging], { stdio: ["inherit", "ignore", "inherit"] });
      if (result.error || result.status !== 0) {
        throw new BackupError("Das Archiv lässt sich nicht entpacken. Ist es eine Sicherung dieser Plattform, und ist die Datei vollständig?");
      }
    },
    "dem Archiv",
    { flag: "--restore-tar", force },
  );
}

/* ─────────────────────────────── Aufruf ─────────────────────────────── */

const USAGE = `Aufruf:
  node scripts/backup.mjs [Zielordner]            Sicherung in einen Ordner (ohne Angabe: ./backups)
  node scripts/backup.mjs --tar > datei.tar       Sicherung als ein Archiv
  node scripts/backup.mjs --restore <Ordner>      Sicherung aus einem Ordner einspielen (Server vorher stoppen)
  node scripts/backup.mjs --restore-tar < datei.tar   Sicherung aus einem Archiv einspielen (Server vorher stoppen)
  … --trotzdem hinter --restore oder --restore-tar: auch einspielen, wenn Dateien von Aufnahmen fehlen`;

async function main(args) {
  const force = args.includes("--trotzdem");
  const [first, second, ...rest] = args.filter((arg) => arg !== "--trotzdem");
  const data = dataDir();
  if (first === "--help" || first === "-h") {
    say(USAGE);
    return;
  }
  if (force && first !== "--restore" && first !== "--restore-tar") throw new BackupError(USAGE);
  if (first === "--tar" && second === undefined) {
    say(`Datenordner: ${data}`);
    await backupToTar(data);
  } else if (first === "--restore" && second !== undefined && rest.length === 0) {
    say(`Datenordner: ${data}`);
    restoreFromFolder(data, second, force);
  } else if (first === "--restore-tar" && second === undefined) {
    say(`Datenordner: ${data}`);
    restoreFromTar(data, force);
  } else if (!first?.startsWith("-") && second === undefined) {
    say(`Datenordner: ${data}`);
    await backupToFolder(data, first ?? "./backups");
  } else {
    throw new BackupError(USAGE);
  }
}

main(process.argv.slice(2)).catch((error) => {
  if (error instanceof BackupError) say(error.message);
  else say(`Unerwarteter Fehler: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  process.exitCode = 1;
});
