import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";

import { openDatabase } from "@/db/client";

/**
 * Das Skript für Sicherungen läuft hier so, wie der Betreiber es startet: als eigener Prozess mit
 * einfachem `node` (ohne tsx), gegen eine Datenbank, die ein anderer Prozess gerade offen hat.
 */
const SCRIPT = path.join(process.cwd(), "scripts", "backup.mjs");

type Run = { status: number | null; stdout: Buffer; stderr: string };

function run(args: string[], options: { dataDir: string; cwd?: string; input?: Buffer; env?: Record<string, string> } = { dataDir: "" }): Run {
  const env: NodeJS.ProcessEnv = { ...process.env, DATA_DIR: options.dataDir, ...options.env };
  if (!options.dataDir) delete env.DATA_DIR;
  // stdin und stdout sind hier nie ein Terminal – wie bei „> datei.tar“ und „< datei.tar“.
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: options.cwd ?? process.cwd(), env, input: options.input ?? Buffer.alloc(0), maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr.toString("utf8") };
}

const scratch = () => mkdtempSync(path.join(tmpdir(), "thinkle-backup-test-"));

/**
 * Ein Datenordner wie auf einer laufenden Plattform: Die Verbindung bleibt offen, und was zuletzt
 * geschrieben wurde, steht nur in thinkle.db-wal.
 */
function liveData(): { dir: string; sqlite: Database.Database; close: () => void } {
  const dir = scratch();
  const { sqlite } = openDatabase(path.join(dir, "thinkle.db"));
  sqlite.pragma("wal_checkpoint(TRUNCATE)");
  sqlite.pragma("wal_autocheckpoint = 0");
  sqlite.exec("CREATE TABLE probe (id INTEGER PRIMARY KEY, word TEXT NOT NULL)");
  sqlite.prepare("INSERT INTO probe (word) VALUES (?)").run("zuletzt geschrieben");
  mkdirSync(path.join(dir, "media"));
  writeFileSync(path.join(dir, "media", "abcdefgh12345678.m4a"), "ton");
  writeFileSync(path.join(dir, "media", "abcdefgh12345678up.part"), "halb");
  open.push(sqlite);
  return { dir, sqlite, close: () => sqlite.close() };
}

const open: Database.Database[] = [];
afterAll(() => {
  for (const sqlite of open) if (sqlite.open) sqlite.close();
});

function words(file: string): string[] {
  const sqlite = new Database(file, { readonly: true });
  try {
    return (sqlite.prepare("SELECT word FROM probe ORDER BY id").all() as Array<{ word: string }>).map((row) => row.word);
  } finally {
    sqlite.close();
  }
}

const hasTar = spawnSync("tar", ["--version"], { stdio: "ignore" }).status === 0;

/**
 * Der Server wurde beendet, ohne die Datenbank zu schließen (Container gestoppt, Absturz): Was
 * zuletzt geschrieben wurde, steht weiter nur in thinkle.db-wal.
 */
function stopWithoutClosing(data: { dir: string; close: () => void }): void {
  // Beim sauberen Schließen übernähme SQLite die Nebendatei in thinkle.db: beide so zurücklegen, wie sie vorher waren.
  for (const name of ["thinkle.db", "thinkle.db-wal"]) copyFileSync(path.join(data.dir, name), path.join(data.dir, `${name}.kopie`));
  data.close();
  for (const name of ["thinkle.db", "thinkle.db-wal"]) renameSync(path.join(data.dir, `${name}.kopie`), path.join(data.dir, name));
}

/** Ein Beitrag mit fertiger Aufnahme – so, wie ihn die Plattform anlegt (nur die Spalten, die sein müssen). */
function addRecordingPost(sqlite: Database.Database, id: string, files: { storageKey: string; posterKey?: string }): void {
  sqlite
    .prepare("INSERT OR IGNORE INTO users (id, email, username, display_name, password_hash, created_at, updated_at) VALUES ('u1', 'u1@example.org', 'u1', 'U Eins', '!', 1, 1)")
    .run();
  sqlite
    .prepare("INSERT INTO media (id, owner_id, kind, mime, size_bytes, storage_key, poster_key, status, created_at) VALUES (?, 'u1', ?, ?, 3, ?, ?, 'ready', 1)")
    .run(id, files.posterKey ? "video" : "audio", files.posterKey ? "video/mp4" : "audio/mp4", files.storageKey, files.posterKey ?? null);
  sqlite.prepare("INSERT INTO posts (id, author_id, kind, media_id, created_at, published_at) VALUES (?, 'u1', ?, ?, 1, 1)").run(`p-${id}`, files.posterKey ? "video" : "audio", id);
}

/** Das Archiv bis zum Ende seiner ersten Datei (thinkle.db) – abgeschnitten genau an einer Blockgrenze. */
function cutAfterFirstFile(archive: Buffer): Buffer {
  expect(archive.subarray(0, 100).toString("latin1").replace(/\0+$/, "")).toBe("thinkle.db");
  const size = Number.parseInt(archive.subarray(124, 136).toString("latin1").replace(/[\0 ]+$/, ""), 8);
  expect(size).toBeGreaterThan(10_000);
  return archive.subarray(0, 512 + Math.ceil(size / 512) * 512);
}

describe("Sicherung (scripts/backup.mjs)", () => {
  it("die bloße Kopie von thinkle.db reicht nicht: das zuletzt Geschriebene steht in der Nebendatei", () => {
    const data = liveData();
    const copy = path.join(scratch(), "thinkle.db");
    copyFileSync(path.join(data.dir, "thinkle.db"), copy);
    const sqlite = new Database(copy, { readonly: true });
    try {
      expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'probe'").get()).toBeUndefined();
    } finally {
      sqlite.close();
    }
  });

  it("sichert bei laufendem Server einen vollständigen Stand: eine Datei mit allem, dazu die Aufnahmen", () => {
    const data = liveData();
    const target = scratch();

    const result = run([target], { dataDir: data.dir });
    expect(result.stderr).toMatch(/Sicherung fertig: /);
    expect(result.status).toBe(0);

    const folders = readdirSync(target);
    expect(folders).toHaveLength(1);
    expect(folders[0]).toMatch(/^thinkle-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
    const backup = path.join(target, folders[0]!);
    // Keine Nebendateien: die eine Datei ist vollständig.
    expect(readdirSync(backup).sort()).toEqual(["media", "thinkle.db"]);
    expect(words(path.join(backup, "thinkle.db"))).toEqual(["zuletzt geschrieben"]);
    // Unfertige Dateien gehören nicht dazu.
    expect(readdirSync(path.join(backup, "media"))).toEqual(["abcdefgh12345678.m4a"]);
    expect(readFileSync(path.join(backup, "media", "abcdefgh12345678.m4a"), "utf8")).toBe("ton");

    // Der Server schreibt danach weiter, als wäre nichts gewesen.
    data.sqlite.prepare("INSERT INTO probe (word) VALUES (?)").run("danach");
    expect(words(path.join(backup, "thinkle.db"))).toEqual(["zuletzt geschrieben"]);
  });

  it("stellt aus einem Ordner wieder her und hebt den bisherigen Stand auf, statt ihn zu löschen", () => {
    const data = liveData();
    const target = scratch();
    expect(run([target], { dataDir: data.dir }).status).toBe(0);
    const backup = path.join(target, readdirSync(target)[0]!);

    // Nach der Sicherung geht etwas verloren – und der Server wird gestoppt (die Nebendateien bleiben liegen).
    data.sqlite.prepare("UPDATE probe SET word = 'kaputt'").run();
    writeFileSync(path.join(data.dir, "media", "zzzzzzzz12345678.m4a"), "neu");
    stopWithoutClosing(data);

    const result = run(["--restore", backup], { dataDir: data.dir });
    expect(result.stderr).toMatch(/Wiederhergestellt aus /);
    expect(result.stderr).toMatch(/Der bisherige Stand wurde nicht gelöscht\. Er liegt in .*vor-wiederherstellung-/);
    expect(result.status).toBe(0);

    // Die alte Nebendatei liegt nicht mehr neben der neuen Datenbank – sie gehört zum alten Stand.
    const names = readdirSync(data.dir).sort();
    expect(names.filter((name) => name.startsWith("thinkle.db"))).toEqual(["thinkle.db"]);
    expect(words(path.join(data.dir, "thinkle.db"))).toEqual(["zuletzt geschrieben"]);
    expect(readdirSync(path.join(data.dir, "media"))).toEqual(["abcdefgh12345678.m4a"]);
    expect(names.some((name) => name.startsWith(".wiederherstellung-"))).toBe(false);
    const aside = path.join(data.dir, names.find((name) => name.startsWith("vor-wiederherstellung-"))!);
    // Der bisherige Stand ist vollständig: Was nur in der Nebendatei stand, steht jetzt in der einen Datei
    // (die Prüfung „läuft der Server noch?“ schließt die alte Datenbank sauber).
    expect(readdirSync(aside).sort()).toEqual(["media", "thinkle.db"]);
    expect(words(path.join(aside, "thinkle.db"))).toEqual(["kaputt"]);
    expect(readdirSync(path.join(aside, "media"))).toContain("zzzzzzzz12345678.m4a");
    // Die Sicherung selbst bleibt unberührt.
    expect(readdirSync(backup).sort()).toEqual(["media", "thinkle.db"]);

    // Der Server startet auf dem wiederhergestellten Stand.
    const reopened = openDatabase(path.join(data.dir, "thinkle.db"));
    open.push(reopened.sqlite);
    expect(reopened.sqlite.prepare("SELECT word FROM probe").all()).toEqual([{ word: "zuletzt geschrieben" }]);
  });

  it.skipIf(!hasTar)("schreibt die Sicherung als ein Archiv und spielt es auf einem leeren Server wieder ein", () => {
    const data = liveData();

    const saved = run(["--tar"], { dataDir: data.dir });
    expect(saved.stderr).toMatch(/Sicherung fertig: Datenbank .* MB, 1 Dateien mit Aufnahmen\./);
    expect(saved.status).toBe(0);
    expect(saved.stdout.length).toBeGreaterThan(10_000);

    const fresh = path.join(scratch(), "data");
    const restored = run(["--restore-tar"], { dataDir: fresh, input: saved.stdout });
    expect(restored.stderr).toMatch(/Wiederhergestellt aus dem Archiv/);
    expect(restored.stderr).not.toMatch(/bisherige Stand/);
    expect(restored.status).toBe(0);
    expect(readdirSync(fresh).sort()).toEqual(["media", "thinkle.db"]);
    expect(words(path.join(fresh, "thinkle.db"))).toEqual(["zuletzt geschrieben"]);
    expect(readdirSync(path.join(fresh, "media"))).toEqual(["abcdefgh12345678.m4a"]);
  });

  it("stellt aus einem Datenordner wieder her (der beiseitegelegte Stand): auch was nur in thinkle.db-wal steht", () => {
    const data = liveData();
    stopWithoutClosing(data);
    expect(readdirSync(data.dir)).toContain("thinkle.db-wal");
    const walBefore = readFileSync(path.join(data.dir, "thinkle.db-wal"));

    const fresh = path.join(scratch(), "data");
    const result = run(["--restore", data.dir], { dataDir: fresh });
    expect(result.stderr).toMatch(/Wiederhergestellt aus /);
    expect(result.status).toBe(0);
    // Eine Datei mit allem – die Zeile, die in der Quelle nur in der Nebendatei stand, ist dabei.
    expect(readdirSync(fresh).sort()).toEqual(["media", "thinkle.db"]);
    expect(words(path.join(fresh, "thinkle.db"))).toEqual(["zuletzt geschrieben"]);
    // Die Quelle bleibt, wie sie war.
    expect(readFileSync(path.join(data.dir, "thinkle.db-wal")).equals(walBefore)).toBe(true);
  });

  it.skipIf(!hasTar)("ein von Hand gepackter Datenordner (mit thinkle.db-wal) kommt vollständig an", () => {
    const data = liveData();
    stopWithoutClosing(data);
    const packed = spawnSync("tar", ["-cf", "-", "-C", data.dir, "thinkle.db", "thinkle.db-wal", "media"], { maxBuffer: 64 * 1024 * 1024 });
    expect(packed.status).toBe(0);

    const fresh = path.join(scratch(), "data");
    const result = run(["--restore-tar"], { dataDir: fresh, input: packed.stdout });
    expect(result.status).toBe(0);
    expect(readdirSync(fresh).sort()).toEqual(["media", "thinkle.db"]);
    expect(words(path.join(fresh, "thinkle.db"))).toEqual(["zuletzt geschrieben"]);
  });

  it("bricht ab, solange der Server läuft – und verändert nichts", () => {
    const data = liveData();
    const target = scratch();
    expect(run([target], { dataDir: data.dir }).status).toBe(0);
    const backup = path.join(target, readdirSync(target)[0]!);
    data.sqlite.prepare("INSERT INTO probe (word) VALUES (?)").run("nach der Sicherung");
    const before = readdirSync(data.dir).sort();

    const refused = run(["--restore", backup], { dataDir: data.dir });
    expect(refused.stderr).toMatch(/Der Server läuft noch/);
    expect(refused.stderr).toMatch(/docker compose stop thinkle/);
    expect(refused.stderr).toMatch(/Es wurde nichts verändert\./);
    expect(refused.stderr).not.toMatch(/Wiederhergestellt/);
    expect(refused.status).toBe(1);
    expect(readdirSync(data.dir).sort()).toEqual(before);

    if (hasTar) {
      const saved = run(["--tar"], { dataDir: data.dir });
      expect(saved.status).toBe(0);
      const refusedTar = run(["--restore-tar"], { dataDir: data.dir, input: saved.stdout });
      expect(refusedTar.stderr).toMatch(/Der Server läuft noch/);
      expect(refusedTar.status).toBe(1);
      expect(readdirSync(data.dir).sort()).toEqual(before);
    }

    // Der Server hat nichts davon gemerkt: Er liest und schreibt weiter.
    data.sqlite.prepare("INSERT INTO probe (word) VALUES (?)").run("läuft weiter");
    expect(data.sqlite.prepare("SELECT word FROM probe ORDER BY id").all()).toEqual([{ word: "zuletzt geschrieben" }, { word: "nach der Sicherung" }, { word: "läuft weiter" }]);

    // Gestoppt geht es.
    data.close();
    const done = run(["--restore", backup], { dataDir: data.dir });
    expect(done.stderr).toMatch(/Wiederhergestellt aus /);
    expect(done.status).toBe(0);
    expect(words(path.join(data.dir, "thinkle.db"))).toEqual(["zuletzt geschrieben"]);
  });

  it("eine beschädigte Datenbank im Datenordner hält das Wiederherstellen nicht auf – sie ist oft der Grund dafür", () => {
    const data = liveData();
    const target = scratch();
    expect(run([target], { dataDir: data.dir }).status).toBe(0);
    const backup = path.join(target, readdirSync(target)[0]!);
    data.close();
    for (const suffix of ["-wal", "-shm"]) rmSync(path.join(data.dir, `thinkle.db${suffix}`), { force: true });
    writeFileSync(path.join(data.dir, "thinkle.db"), Buffer.alloc(8192, 7));

    const result = run(["--restore", backup], { dataDir: data.dir });
    expect(result.stderr).toMatch(/Wiederhergestellt aus /);
    expect(result.status).toBe(0);
    expect(words(path.join(data.dir, "thinkle.db"))).toEqual(["zuletzt geschrieben"]);
    const aside = path.join(data.dir, readdirSync(data.dir).find((name) => name.startsWith("vor-wiederherstellung-"))!);
    expect(readFileSync(path.join(aside, "thinkle.db")).equals(Buffer.alloc(8192, 7))).toBe(true);
  });

  it.skipIf(!hasTar)("lehnt ein Archiv ab, das an einer Blockgrenze endet: die Datenbank nennt Aufnahmen, deren Dateien fehlen", () => {
    const data = liveData();
    addRecordingPost(data.sqlite, "abcdefgh12345678", { storageKey: "abcdefgh12345678.m4a" });
    const saved = run(["--tar"], { dataDir: data.dir });
    expect(saved.status).toBe(0);
    const cut = cutAfterFirstFile(saved.stdout);
    // tar selbst merkt das fehlende Ende nicht.
    expect(spawnSync("tar", ["-tf", "-"], { input: cut }).status).toBe(0);

    const fresh = path.join(scratch(), "data");
    const refused = run(["--restore-tar"], { dataDir: fresh, input: cut });
    expect(refused.stderr).toMatch(/In der Sicherung fehlt 1 von 1 Aufnahmen.* – ist die Datei vollständig\? Es wurde nichts verändert\./);
    expect(refused.stderr).toMatch(/mit --trotzdem direkt hinter --restore-tar\./);
    expect(refused.stderr).not.toMatch(/Wiederhergestellt/);
    expect(refused.status).toBe(1);
    expect(readdirSync(fresh)).toEqual([]);

    // Das vollständige Archiv geht.
    const whole = run(["--restore-tar"], { dataDir: fresh, input: saved.stdout });
    expect(whole.stderr).not.toMatch(/fehl/);
    expect(whole.status).toBe(0);
    expect(readdirSync(path.join(fresh, "media"))).toEqual(["abcdefgh12345678.m4a"]);
  });

  it("lehnt eine Sicherung ab, in der die Datei einer Aufnahme oder ihr Standbild fehlt – außer mit --trotzdem", () => {
    const data = liveData();
    addRecordingPost(data.sqlite, "abcdefgh12345678", { storageKey: "abcdefgh12345678.m4a" });
    addRecordingPost(data.sqlite, "videovid12345678", { storageKey: "videovid12345678.mp4", posterKey: "videovid12345678p.jpg" });
    addRecordingPost(data.sqlite, "zweitton12345678", { storageKey: "zweitton12345678.m4a" });
    writeFileSync(path.join(data.dir, "media", "videovid12345678.mp4"), "bild");
    writeFileSync(path.join(data.dir, "media", "videovid12345678p.jpg"), "standbild");
    writeFileSync(path.join(data.dir, "media", "zweitton12345678.m4a"), "ton");
    // Eine Aufnahme, die nie geteilt wurde, zählt nicht: Ihre Datei darf fehlen.
    data.sqlite.prepare("INSERT INTO media (id, owner_id, kind, mime, size_bytes, storage_key, status, created_at) VALUES ('nieget', 'u1', 'audio', 'audio/mp4', 3, 'nieget.m4a', 'ready', 1)").run();
    const target = scratch();
    expect(run([target], { dataDir: data.dir }).status).toBe(0);
    const backup = path.join(target, readdirSync(target)[0]!);
    data.close();
    const before = readdirSync(data.dir).sort();

    // Vollständig: kein Wort über fehlende Aufnahmen.
    const fresh = path.join(scratch(), "data");
    const whole = run(["--restore", backup], { dataDir: fresh });
    expect(whole.stderr).not.toMatch(/fehl/);
    expect(whole.status).toBe(0);

    rmSync(path.join(backup, "media", "videovid12345678p.jpg"));
    rmSync(path.join(backup, "media", "zweitton12345678.m4a"));
    const refused = run(["--restore", backup], { dataDir: data.dir });
    expect(refused.stderr).toMatch(/In der Sicherung fehlen 2 von 3 Aufnahmen.* – ist die Datei vollständig\? Es wurde nichts verändert\./);
    expect(refused.stderr).toMatch(/mit --trotzdem direkt hinter --restore\./);
    expect(refused.status).toBe(1);
    expect(readdirSync(data.dir).sort()).toEqual(before);

    // Wer keine bessere Sicherung hat, kommt trotzdem an seine Daten – mit einem deutlichen Hinweis.
    const forced = run(["--restore", "--trotzdem", backup], { dataDir: data.dir });
    expect(forced.stderr).toMatch(/Achtung: In der Sicherung fehlen 2 von 3 Aufnahmen/);
    expect(forced.stderr).toMatch(/Wiederhergestellt aus /);
    expect(forced.status).toBe(0);
    expect(readdirSync(path.join(data.dir, "media")).sort()).toEqual(["abcdefgh12345678.m4a", "videovid12345678.mp4"]);

    // --trotzdem gehört nur zum Wiederherstellen.
    const wrong = run(["--trotzdem"], { dataDir: data.dir });
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toMatch(/^Aufruf:/);
  });

  it("lässt den bisherigen Stand unberührt, wenn die Sicherung nichts taugt", () => {
    const data = liveData();
    data.close();
    const before = readdirSync(data.dir).sort();

    const broken = scratch();
    writeFileSync(path.join(broken, "thinkle.db"), "keine Datenbank");
    const wrong = run(["--restore", broken], { dataDir: data.dir });
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toMatch(/lässt sich nicht lesen|beschädigt|keine Datenbank dieser Plattform/);

    const empty = run(["--restore", scratch()], { dataDir: data.dir });
    expect(empty.status).toBe(1);
    expect(empty.stderr).toMatch(/liegt keine thinkle\.db/);

    if (hasTar) {
      const cut = run(["--restore-tar"], { dataDir: data.dir, input: Buffer.from("das ist kein Archiv") });
      expect(cut.status).toBe(1);
      expect(cut.stderr).toMatch(/lässt sich nicht entpacken/);
    }

    expect(readdirSync(data.dir).sort()).toEqual(before);
    expect(words(path.join(data.dir, "thinkle.db"))).toEqual(["zuletzt geschrieben"]);
  });

  it("sagt verständlich, wenn im Datenordner keine Datenbank liegt, und hinterlässt keine halbe Sicherung", () => {
    const target = scratch();
    const result = run([target], { dataDir: scratch() });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Hier liegt keine Datenbank: .*thinkle\.db/);
    expect(result.stderr).toMatch(/DATA_DIR/);
    expect(readdirSync(target)).toEqual([]);
  });

  it("findet den Datenordner wie der Server: aus der Umgebung, sonst aus .env.local, sonst ./data", () => {
    const data = liveData();
    const project = scratch();
    writeFileSync(path.join(project, ".env.local"), `# Einstellungen\nDATA_DIR=${data.dir}\n`);
    const result = run([], { dataDir: "", cwd: project });
    expect(result.stderr).toContain(`Datenordner: ${data.dir}`);
    expect(result.status).toBe(0);
    expect(existsSync(path.join(project, "backups"))).toBe(true);
    expect(readdirSync(path.join(project, "backups"))).toHaveLength(1);
  });
});
