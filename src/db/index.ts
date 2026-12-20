/**
 * Der eine Zugang zur Datenbank für den Server:
 *
 *   import { db, schema } from "@/db";
 *   const user = db.select().from(schema.users).where(eq(schema.users.id, id)).get();
 *
 * - Die Datei wird erst beim ersten Zugriff geöffnet (und dabei migriert), nie beim Import.
 * - Die Verbindung liegt auf `globalThis`: sie überlebt das Neuladen von Modulen in `next dev`
 *   und wird von allen Teilen des Servers geteilt.
 * - Abfragen sind synchron (`.get()`, `.all()`, `.run()`); in `db.transaction((tx) => …)` immer
 *   `tx` benutzen und kein `await` verwenden.
 */
import "server-only";

import path from "node:path";

import { env } from "@/lib/env";

import { type Db, openDatabase, type Sqlite, wrapDatabase } from "./client";

export type { Db, DbOrTx, Tx } from "./client";
export * as schema from "./schema";

type Store = { sqlite?: Sqlite };

const globalStore = globalThis as typeof globalThis & { __thinkleDb?: Store };
const store: Store = (globalStore.__thinkleDb ??= {});

let wrapper: Db | undefined;

export function databaseFile(): string {
  return path.join(/* turbopackIgnore: true */ env.DATA_DIR, "thinkle.db");
}

export function getSqlite(): Sqlite {
  if (!store.sqlite) {
    // Beim Bauen gibt es keine Datenbank. Wer hier landet, hat eine Seite, die beim Bauen
    // vorgerendert wird, obwohl sie Daten liest – ihr Inhalt wäre für immer eingefroren.
    if (process.env.NEXT_PHASE === "phase-production-build") {
      throw new Error(
        "Datenbankzugriff während `next build`. Die Route muss zur Laufzeit rendern: " +
          '`export const dynamic = "force-dynamic"` setzen oder vor dem Zugriff `await connection()` aufrufen.',
      );
    }
    const opened = openDatabase(databaseFile());
    store.sqlite = opened.sqlite;
    wrapper = opened.db;
  }
  return store.sqlite;
}

export function getDb(): Db {
  if (!wrapper) wrapper = wrapDatabase(getSqlite());
  return wrapper;
}

/** Bequemer Zugriff: verhält sich wie `getDb()`, öffnet die Datenbank aber erst bei Benutzung. */
export const db: Db = new Proxy({} as Db, {
  get(_target, property) {
    const real = getDb();
    const value = Reflect.get(real, property, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});
