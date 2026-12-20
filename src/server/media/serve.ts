import "server-only";

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

import { ifNoneMatchMatches, ifRangeMatches, parseRange, type ByteRange } from "./range";

/**
 * Liefert eine gespeicherte Datei aus – mit Bereichsanfragen (Range), wie Safari sie verlangt.
 * 200 ganze Datei · 206 Bereich · 304 unverändert · 416 Bereich nicht erfüllbar; HEAD ohne Körper.
 *
 * Hinweis zu Next.js 16: Route Handler verlieren den Kopf `Content-Length` (Next entfernt ihn aus
 * jeder Antwort). Die Länge steht deshalb verlässlich in `Content-Range` (bei 206) – daran
 * orientieren sich die Player. Wir setzen `Content-Length` trotzdem, für Umgebungen, die ihn
 * durchlassen.
 */
export type ServeOptions = {
  /** voller Pfad der Datei (aus `mediaPath()`) */
  file: string;
  /** aus unserer Datenbank bzw. fest – nie vom Hochladenden */
  contentType: string;
  /** selbst erzeugter Dateiname für „Sichern unter“ */
  filename: string;
  cacheControl: string;
  /** stabiler Teil der ETag-Kennung, z. B. die Kennung der Aufnahme */
  etagSeed: string;
};

export type ServePlan = {
  status: 200 | 206 | 304 | 404 | 416;
  headers: Record<string, string>;
  range?: ByteRange;
  hasBody: boolean;
};

type HeaderGetter = (name: string) => string | null;

const NOT_FOUND: ServePlan = { status: 404, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }, hasBody: false };

/** Entscheidet Status und Kopfzeilen. Getrennt vom Ausliefern, damit es sich ohne Netz prüfen lässt. */
export async function planServe(method: string, header: HeaderGetter, options: ServeOptions): Promise<ServePlan> {
  let info: { size: number; mtimeMs: number };
  try {
    const stats = await stat(options.file);
    if (!stats.isFile()) return NOT_FOUND;
    info = { size: stats.size, mtimeMs: stats.mtimeMs };
  } catch {
    return NOT_FOUND;
  }

  const etag = `"${options.etagSeed}-${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const headers: Record<string, string> = {
    "Accept-Ranges": "bytes",
    "Cache-Control": options.cacheControl,
    ETag: etag,
    "Last-Modified": new Date(info.mtimeMs).toUTCString(),
    // Hochgeladenes darf nie als etwas anderes gedeutet werden als der Typ, den wir festgestellt haben.
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `inline; filename="${options.filename}"`,
    // Andere Seiten dürfen unsere Aufnahmen nicht einbetten.
    "Cross-Origin-Resource-Policy": "same-origin",
    // Wer zusehen darf, hängt von der Sitzung ab.
    Vary: "Cookie",
  };

  if (ifNoneMatchMatches(header("if-none-match"), etag)) return { status: 304, headers, hasBody: false };

  let range = parseRange(header("range"), info.size);
  if (range.kind !== "full" && !ifRangeMatches(header("if-range"), etag, info.mtimeMs)) range = { kind: "full" };

  if (range.kind === "unsatisfiable") {
    headers["Content-Range"] = `bytes */${info.size}`;
    return { status: 416, headers, hasBody: false };
  }

  headers["Content-Type"] = options.contentType;
  const hasBody = method !== "HEAD";
  if (range.kind === "partial") {
    const { start, end } = range.range;
    headers["Content-Range"] = `bytes ${start}-${end}/${info.size}`;
    headers["Content-Length"] = String(end - start + 1);
    return { status: 206, headers, range: range.range, hasBody };
  }
  headers["Content-Length"] = String(info.size);
  return { status: 200, headers, hasBody };
}

/** Antwort für einen Route Handler (GET und HEAD). */
export async function serveFile(request: Request, options: ServeOptions): Promise<Response> {
  const plan = await planServe(request.method, (name) => request.headers.get(name), options);
  if (plan.status === 404) return notFoundResponse();
  if (!plan.hasBody) return new Response(null, { status: plan.status, headers: plan.headers });

  // `end` ist bei fs wie bei HTTP einschließlich. Bricht der Browser ab (Safari tut das ständig),
  // schließt das Abbrechen des Web-Streams auch die Datei.
  const stream = createReadStream(options.file, plan.range ? { start: plan.range.start, end: plan.range.end, highWaterMark: 256 * 1024 } : { highWaterMark: 256 * 1024 });
  return new Response(Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>, { status: plan.status, headers: plan.headers });
}

/** Dieselbe Antwort für „gibt es nicht“ und „darfst du nicht sehen“. */
export function notFoundResponse(): Response {
  return new Response("Nicht gefunden.", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
