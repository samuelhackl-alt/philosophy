/**
 * Öffnet die SQLite-Datei und bringt sie auf den aktuellen Stand. Ohne Next.js-Importe, damit
 * derselbe Code vom Server, von Skripten (scripts/) und von Tests benutzt wird.
 *
 * better-sqlite3 arbeitet synchron: jede Abfrage ist abgeschlossen, bevor die nächste Zeile läuft.
 * Transaktionen sind deshalb einfache Funktionen ohne `await` und können sich nicht überschneiden.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

import * as schema from "./schema";

export type Sqlite = Database.Database;
export type Db = ReturnType<typeof wrap>;
/** Das Argument von `db.transaction((tx) => …)`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Alles, womit Abfragen laufen können: die Datenbank oder eine offene Transaktion. */
export type DbOrTx = Db | Tx;

export function migrationsFolder(): string {
  return process.env.MIGRATIONS_DIR || path.join(process.cwd(), "drizzle");
}

function wrap(sqlite: Sqlite) {
  return drizzle(sqlite, { schema, logger: process.env.DB_LOG === "1" });
}

/** Volltextsuche über veröffentlichte Beiträge. Wird von src/server/search gefüllt. */
function ensureSearchIndex(sqlite: Sqlite): void {
  sqlite.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(
      post_id UNINDEXED,
      title,
      body,
      author,
      tokenize = 'unicode61 remove_diacritics 2',
      prefix = '2 3'
    );
  `);
}

/**
 * @param file Pfad zur Datenbankdatei oder ":memory:" (Tests)
 */
export function openDatabase(file: string): { sqlite: Sqlite; db: Db } {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  // WAL: Lesen und Schreiben blockieren sich nicht (z. B. Server und ein Skript gleichzeitig).
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  const db = wrap(sqlite);
  migrate(db, { migrationsFolder: migrationsFolder() });
  ensureSearchIndex(sqlite);
  return { sqlite, db };
}

/** Neuer Drizzle-Zugriff auf eine bereits offene Verbindung (kostet nichts). */
export function wrapDatabase(sqlite: Sqlite): Db {
  return wrap(sqlite);
}
