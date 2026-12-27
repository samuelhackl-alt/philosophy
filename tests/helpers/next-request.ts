import { createHash } from "node:crypto";

import { db, schema } from "@/db";
import { newId, newSecret } from "@/lib/ids";

/**
 * Die Anfrage, wie Next.js sie Server Actions und Route Handlern zeigt – für Tests, die diese direkt
 * aufrufen. Eine Testdatei ersetzt damit die drei Module von Next.js:
 *
 *   vi.mock("next/headers", async () => (await import("../helpers/next-request")).nextHeaders);
 *   vi.mock("next/navigation", async () => (await import("../helpers/next-request")).nextNavigation);
 *   vi.mock("next/cache", async () => (await import("../helpers/next-request")).nextCache);
 *
 * und sagt vor jedem Aufruf, wer fragt: `asGuest()` oder `asMember(userId)`. Die Sitzung ist echt
 * (eine Zeile in `sessions`, der Wert im Cookie): `getViewer()` läuft unverändert.
 *
 * Diese Datei importiert nichts, was selbst `next/headers` lädt – sonst entstünde ein Kreis.
 */

type Written = { name: string; value: string; options?: Record<string, unknown> };

/** `redirect()` und `notFound()` brechen in Next.js mit einem Fehler ab – hier mit einem, der sagt, wohin. */
class RedirectError extends Error {
  constructor(readonly path: string) {
    super(`redirect(${path})`);
  }
}
class NotFoundError extends Error {
  constructor() {
    super("notFound()");
  }
}

/**
 * Der Zustand liegt auf `globalThis`: Lädt ein Test die Module neu (`withEnv`), entsteht auch diese
 * Datei ein zweites Mal – beide Fassungen müssen dieselbe Anfrage und dieselben Fehlerklassen sehen.
 */
type Shared = {
  cookies: Map<string, string>;
  written: Written[];
  headers: Headers;
  revalidated: string[];
  RedirectSignal: typeof RedirectError;
  NotFoundSignal: typeof NotFoundError;
};
const globals = globalThis as typeof globalThis & { __thinkleTestRequest?: Shared };
const state = (globals.__thinkleTestRequest ??= {
  cookies: new Map<string, string>(),
  written: [],
  headers: new Headers(),
  revalidated: [],
  RedirectSignal: RedirectError,
  NotFoundSignal: NotFoundError,
});

const jar = {
  get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined),
  set: (name: string, value: string, options?: Record<string, unknown>) => {
    state.cookies.set(name, value);
    state.written.push({ name, value, options });
  },
  delete: (name: string) => {
    state.cookies.delete(name);
    state.written.push({ name, value: "" });
  },
};

export const nextHeaders = { cookies: async () => jar, headers: async () => state.headers };

export const RedirectSignal = state.RedirectSignal;
export type RedirectSignal = RedirectError;
export const NotFoundSignal = state.NotFoundSignal;
export type NotFoundSignal = NotFoundError;

export const nextNavigation = {
  redirect(path: string): never {
    throw new RedirectSignal(path);
  },
  notFound(): never {
    throw new NotFoundSignal();
  },
};

export const nextCache = {
  revalidatePath(path: string): void {
    state.revalidated.push(path);
  },
};

export const SESSION_COOKIE = "sid";

/** Legt eine Sitzung direkt in der Datenbank an und gibt Kennung und Cookie-Wert zurück. */
export function makeSession(userId: string): { id: string; secret: string } {
  const secret = newSecret();
  const now = Date.now();
  const id = newId();
  db.insert(schema.sessions)
    .values({
      id,
      tokenHash: createHash("sha256").update(secret).digest("hex"),
      userId,
      userAgent: "test",
      createdAt: now,
      lastUsedAt: now,
      expiresAt: now + 30 * 24 * 60 * 60 * 1000,
    })
    .run();
  return { id, secret };
}

export type Visit = {
  /** Cookie-Wert einer Sitzung (`makeSession().secret`); ohne ihn fragt ein Gast */
  session?: string;
  /** Adresse des Geräts, wie sie der Proxy in `X-Forwarded-For` schreibt */
  client?: string;
  /** weitere Kopfzeilen der Anfrage */
  headers?: Record<string, string>;
};

/** Was die Action an der Antwort verändert hat: gesetzte Cookies und neu zu zeichnende Pfade. */
export type Effects = { written: Written[]; revalidated: string[] };

/** Stellt die nächste Anfrage nach. */
export function visit(options: Visit = {}): Effects {
  state.cookies = new Map(options.session ? [[SESSION_COOKIE, options.session]] : []);
  state.written = [];
  state.revalidated = [];
  state.headers = new Headers({ host: "localhost:3000", ...(options.client ? { "x-forwarded-for": options.client } : {}), ...options.headers });
  return { written: state.written, revalidated: state.revalidated };
}

/** Ein Gast fragt: kein Cookie. */
export function asGuest(options: Omit<Visit, "session"> = {}): Effects {
  return visit(options);
}

/** Ein Mitglied fragt – mit einer frischen, echten Sitzung dieses Kontos. */
export function asMember(userId: string, options: Omit<Visit, "session"> = {}): Effects & { sessionId: string } {
  const session = makeSession(userId);
  return { ...visit({ ...options, session: session.secret }), sessionId: session.id };
}

export function form(fields: Record<string, string | string[] | File>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (Array.isArray(value)) for (const entry of value) data.append(name, entry);
    else data.set(name, value);
  }
  return data;
}

/**
 * Eine echte Anfrage für einen Route Handler. Dieselben Kopfzeilen und dasselbe Cookie sieht der
 * Handler auch über `cookies()` und `headers()`.
 */
export function browserRequest(url: string, init: RequestInit & { session?: string; client?: string } = {}): Request {
  const { session, client, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (!headers.has("host")) headers.set("host", new URL(url).host);
  if (client) headers.set("x-forwarded-for", client);
  if (session) headers.set("cookie", `${SESSION_COOKIE}=${session}`);
  visit({ session, headers: Object.fromEntries(headers) });
  return new Request(url, { ...rest, headers, ...(rest.body ? { duplex: "half" } : {}) } as RequestInit);
}
