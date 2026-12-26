import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
    copyFileSync(path.join(data.dir, "thinkle.db-wal"), path.join(data.dir, "wal.kopie"));
    data.close();
    copyFileSync(path.join(data.dir, "wal.kopie"), path.join(data.dir, "thinkle.db-wal"));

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
    expect(readdirSync(aside)).toEqual(expect.arrayContaining(["thinkle.db", "thinkle.db-wal", "media"]));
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

  it("lässt den bisherigen Stand unberührt, wenn die Sicherung nichts taugt", () => {
    const data = liveData();
    data.close();
    const before = readdirSync(data.dir).sort();

    const broken = scratch();
    writeFileSync(path.join(broken, "thinkle.db"), "keine Datenbank");
    const wrong = run(["--restore", broken], { dataDir: data.dir });
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toMatch(/lässt sich nicht lesen|beschädigt|keine Datenbank von Thinkle/);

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
