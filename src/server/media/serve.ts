import "server-only";

import type { ReadStream } from "node:fs";
import { open, stat, type FileHandle } from "node:fs/promises";

import { MEDIA_LENGTH_HEADER } from "./content-length";
import { ifNoneMatchMatches, ifRangeMatches, parseRange, type ByteRange } from "./range";

/**
 * Liefert eine gespeicherte Datei aus – mit Bereichsanfragen (Range), wie Safari sie verlangt.
 * 200 ganze Datei · 206 Bereich · 304 unverändert · 416 Bereich nicht erfüllbar; HEAD ohne Körper.
 *
 * Hinweis zu Next.js 16: Route Handler verlieren den Kopf `Content-Length` (Next entfernt ihn aus
 * jeder Antwort). Deshalb steht die genaue Länge des Körpers zusätzlich im eigenen Kopf
 * `X-Media-Length`; `./content-length` macht daraus beim Absenden wieder `Content-Length`.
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
  try {
    const stats = await stat(options.file);
    return stats.isFile() ? planFor(method, header, options, stats) : NOT_FOUND;
  } catch {
    return NOT_FOUND;
  }
}

/** Dasselbe für eine Datei, deren Größe und Änderungszeit schon feststehen. */
function planFor(method: string, header: HeaderGetter, options: ServeOptions, info: { size: number; mtimeMs: number }): ServePlan {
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
    // Länge des Bereichs, nicht der Datei.
    headers["Content-Length"] = headers[MEDIA_LENGTH_HEADER] = String(end - start + 1);
    return { status: 206, headers, range: range.range, hasBody };
  }
  headers["Content-Length"] = headers[MEDIA_LENGTH_HEADER] = String(info.size);
  return { status: 200, headers, hasBody };
}

/** So große Stücke werden gelesen und gesendet. */
const CHUNK_BYTES = 256 * 1024;

/**
 * Macht aus der geöffneten Datei den Körper der Antwort – und sorgt dafür, dass sie in jedem Fall
 * wieder geschlossen wird:
 *  - zu Ende gelesen: der Dateistrom schließt sich selbst;
 *  - der Leser gibt auf (`cancel`): schließen;
 *  - die Anfrage bricht ab (`signal`): schließen – auch wenn nie jemand zu lesen begonnen hat.
 *    Das ist der Fall, der sonst für immer eine offene Datei hinterließ: ist der Browser schon weg,
 *    liest Next.js den Körper gar nicht erst und bricht ihn auch nicht ab.
 *
 * Gelesen wird nur auf Anforderung (`pull`, ohne Vorrat): so kann nie ein Stück in einen Strom
 * geraten, der schon beendet ist.
 *
 * `announced` ist die Länge, die in den Kopfzeilen steht: Endet die Datei vorher, endet der Körper
 * mit einem Fehler (mehr als angekündigt kann nicht kommen – gelesen wird mit festem Ende).
 */
function bodyFrom(stream: ReadStream, signal: AbortSignal, announced: number): ReadableStream<Uint8Array> {
  let sent = 0;
  const chunks = stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const onAbort = () => stream.destroy();
  signal.addEventListener("abort", onAbort, { once: true });
  stream.once("close", () => signal.removeEventListener("abort", onAbort));
  // Ein Lesefehler, bevor jemand liest (Datei inzwischen gelöscht), darf den Server nicht treffen;
  // wer später liest, bekommt ihn über `pull` gemeldet.
  stream.on("error", () => {});

  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const next = await chunks.next();
          if (!next.done) {
            sent += next.value.byteLength;
            controller.enqueue(next.value);
          } else if (sent === announced) controller.close();
          // Die Datei wurde gekürzt, während sie hinausging: Die angekündigte Länge ist nicht mehr zu
          // halten. Ein Fehler lässt Next.js die Verbindung trennen – ein stilles Ende ließe den
          // Browser auf den Rest warten.
          else controller.error(new Error(`Aufnahme endet nach ${sent} von ${announced} Bytes: Die Datei hat sich während des Sendens geändert.`));
        } catch (error) {
          controller.error(signal.aborted ? signal.reason : error);
        }
      },
      cancel() {
        stream.destroy();
      },
    },
    { highWaterMark: 0 },
  );
}

/** Antwort für einen Route Handler (GET und HEAD). */
export async function serveFile(request: Request, options: ServeOptions): Promise<Response> {
  const header: HeaderGetter = (name) => request.headers.get(name);
  // Für alles ohne Körper (304, 416, HEAD) genügt ein Blick auf den Pfad.
  const glance = await planServe(request.method, header, options);
  if (glance.status === 404) return notFoundResponse();
  if (!glance.hasBody) return new Response(null, { status: glance.status, headers: glance.headers });

  // Der Browser ist schon weg (Safari bricht Anfragen nach Aufnahmen ständig ab): die Datei gar
  // nicht erst öffnen. Die Antwort liest niemand mehr; 499 steht nur für das Protokoll.
  if (request.signal.aborted) return goneResponse();

  // Mit Körper: Länge und Bytes kommen aus derselben geöffneten Datei. Wird die Datei am Pfad
  // inzwischen ausgetauscht (jemand spielt bei laufendem Server eine Sicherung zurück), bleibt die
  // Antwort in sich stimmig – die angekündigte Länge ist die der Datei, die gelesen wird.
  let handle: FileHandle;
  try {
    handle = await open(options.file, "r");
  } catch {
    return notFoundResponse();
  }
  let stream: ReadStream | undefined;
  try {
    const stats = await handle.stat();
    const plan = stats.isFile() ? planFor(request.method, header, options, stats) : NOT_FOUND;
    if (plan.status === 404) return notFoundResponse();
    const length = Number(plan.headers[MEDIA_LENGTH_HEADER] ?? 0);
    // Seit dem Blick hat sich die Datei geändert und es gibt nichts mehr zu senden (304, 416) – oder sie ist leer.
    if (!plan.hasBody || length === 0) return new Response(null, { status: plan.status, headers: plan.headers });
    // Brach die Anfrage während des Öffnens ab, erführe es der Körper nicht mehr: gleich schließen.
    if (request.signal.aborted) return goneResponse();

    // Immer mit festem Ende (bei fs wie bei HTTP einschließlich): Wächst die Datei, während sie
    // hinausgeht, kommt trotzdem kein Byte mehr als angekündigt.
    const start = plan.range ? plan.range.start : 0;
    stream = handle.createReadStream({ start, end: start + length - 1, highWaterMark: CHUNK_BYTES });
    return new Response(bodyFrom(stream, request.signal, length), { status: plan.status, headers: plan.headers });
  } finally {
    // Ohne Dateistrom gibt es niemanden, der die Datei später schließt.
    if (!stream) await handle.close().catch(() => {});
  }
}

function goneResponse(): Response {
  return new Response(null, { status: 499, headers: { "Cache-Control": "no-store" } });
}

/** Dieselbe Antwort für „gibt es nicht“ und „darfst du nicht sehen“. */
export function notFoundResponse(): Response {
  return new Response("Nicht gefunden.", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
