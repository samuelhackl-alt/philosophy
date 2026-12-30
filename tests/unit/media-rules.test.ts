import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, renameSync, truncateSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { limits } from "@/config/site";
import { cleanPeaks, normalizePeaks, PEAK_COUNT, peaksFromLevels, peaksFromPcm16, resamplePeaks } from "@/lib/media/peaks";
import { blobTypeFor, pickRecordingFormat } from "@/lib/media/recording-format";
import { readDurationSeconds } from "@/lib/media/duration";
import { DURATION_TOLERANCE_MS, exceedsMaxDuration, holdsRecording, isCapturing, isMediaId, isMediaKind, maxBytes, maxBytesText, maxDurationText, maxSeconds, tooLongMessage } from "@/lib/media/rules";
import { SEEK_SLOP_PX, swipeIntent } from "@/lib/media/seek-gesture";
import { discardRecording, keepRecording, releaseRecording, UploadError, uploadRecording, whenDiscarded } from "@/lib/media/upload";
import { mediaStatusUrl, mediaUrl, posterUrl, uploadUrl } from "@/lib/media/urls";
import { buildNormalizeArgs, durationCapSeconds, ffmpegAvailable, ffmpegKnown, MediaRejectedError, planNormalization, type ProbeResult } from "@/server/media/ffmpeg";
import { originalKey, partKey, playableKey, posterKey } from "@/server/media/keys";
import { mediaPath } from "@/server/media/files";
import { ifNoneMatchMatches, ifRangeMatches, parseRange } from "@/server/media/range";
import { installMediaContentLength, MEDIA_LENGTH_HEADER } from "@/server/media/content-length";
import { planServe, serveFile } from "@/server/media/serve";
import { containerAllowedFor, containerFromMime, demuxerFor, sniffMedia, uploadedMime } from "@/server/media/sniff";

const bytes = (...parts: Array<string | number[]>) =>
  new Uint8Array(Buffer.concat([...parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part))), Buffer.alloc(64)]));

describe("Erkennen am Dateianfang", () => {
  it("erkennt die fünf erlaubten Formate", () => {
    expect(sniffMedia(bytes([0, 0, 0, 0x20], "ftypisom"))).toBe("mp4");
    expect(sniffMedia(bytes([0, 0, 0, 0x1c], "ftypM4A "))).toBe("mp4");
    expect(sniffMedia(bytes([0, 0, 0, 0x14], "ftypqt  "))).toBe("mp4");
    expect(sniffMedia(bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84], "webm"))).toBe("webm");
    expect(sniffMedia(bytes("OggS", [0, 2, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("ogg");
    expect(sniffMedia(bytes("RIFF", [1, 2, 3, 4], "WAVEfmt "))).toBe("wav");
    expect(sniffMedia(bytes("ID3", [4, 0, 0, 0, 0, 0, 0x15]))).toBe("mp3");
    expect(sniffMedia(bytes([0xff, 0xfb, 0x90, 0x64]))).toBe("mp3");
  });

  it("lehnt alles andere ab", () => {
    expect(sniffMedia(new Uint8Array(4))).toBeNull();
    expect(sniffMedia(bytes("#EXTM3U\n#EXT-X-VERSION:3\n"))).toBeNull();
    expect(sniffMedia(bytes("ffconcat version 1.0\nfile /etc/passwd\n"))).toBeNull();
    expect(sniffMedia(bytes([0x89], "PNG\r\n", [0x1a, 0x0a]))).toBeNull();
    expect(sniffMedia(bytes("<!doctype html><script>"))).toBeNull();
    expect(sniffMedia(bytes("<svg xmlns='http://www.w3.org/2000/svg'>"))).toBeNull();
    // Standbilder im MP4-Gewand (HEIC, AVIF)
    expect(sniffMedia(bytes([0, 0, 0, 0x18], "ftypheic"))).toBeNull();
    expect(sniffMedia(bytes([0, 0, 0, 0x18], "ftypavif"))).toBeNull();
    // Matroska, das kein WebM ist
    expect(sniffMedia(new Uint8Array(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x88]), Buffer.from("matroska"), Buffer.alloc(64)])))).toBeNull();
    // AAC ohne Container (ADTS) sieht einem MP3-Rahmen ähnlich
    expect(sniffMedia(bytes([0xff, 0xf1, 0x50, 0x80]))).toBeNull();
    expect(sniffMedia(bytes("RIFF", [1, 2, 3, 4], "AVI LIST"))).toBeNull();
  });

  it("ordnet Typ, Demuxer und erlaubte Formen zu", () => {
    expect(containerAllowedFor("video", "mp4")).toBe(true);
    expect(containerAllowedFor("video", "webm")).toBe(true);
    expect(containerAllowedFor("video", "wav")).toBe(false);
    expect(containerAllowedFor("video", "mp3")).toBe(false);
    expect(containerAllowedFor("audio", "ogg")).toBe(true);
    for (const container of ["mp4", "webm", "ogg", "mp3", "wav"] as const) {
      expect(containerFromMime(uploadedMime("audio", container))).toBe(container);
      expect(demuxerFor(container)).toMatch(/^[a-z0-9]+$/);
    }
    expect(uploadedMime("video", "webm")).toBe("video/webm");
    expect(containerFromMime("text/html")).toBeNull();
  });
});

describe("Bereichsanfragen", () => {
  it("liest einfache Bereiche", () => {
    expect(parseRange(null, 1000)).toEqual({ kind: "full" });
    expect(parseRange("bytes=0-1", 1000)).toEqual({ kind: "partial", range: { start: 0, end: 1 } });
    expect(parseRange("bytes=0-", 1000)).toEqual({ kind: "partial", range: { start: 0, end: 999 } });
    expect(parseRange("bytes=500-", 1000)).toEqual({ kind: "partial", range: { start: 500, end: 999 } });
    expect(parseRange("bytes=200-299", 1000)).toEqual({ kind: "partial", range: { start: 200, end: 299 } });
    expect(parseRange(" bytes=999-999 ", 1000)).toEqual({ kind: "partial", range: { start: 999, end: 999 } });
  });

  it("kürzt ein zu weites Ende und kennt „die letzten N Bytes“", () => {
    expect(parseRange("bytes=900-5000", 1000)).toEqual({ kind: "partial", range: { start: 900, end: 999 } });
    expect(parseRange("bytes=-100", 1000)).toEqual({ kind: "partial", range: { start: 900, end: 999 } });
    expect(parseRange("bytes=-5000", 1000)).toEqual({ kind: "partial", range: { start: 0, end: 999 } });
  });

  it("meldet Unerfüllbares und übergeht Unlesbares", () => {
    expect(parseRange("bytes=1000-", 1000)).toEqual({ kind: "unsatisfiable" });
    expect(parseRange("bytes=5000-6000", 1000)).toEqual({ kind: "unsatisfiable" });
    expect(parseRange("bytes=-0", 1000)).toEqual({ kind: "unsatisfiable" });
    expect(parseRange("bytes=0-", 0)).toEqual({ kind: "unsatisfiable" });
    expect(parseRange("bytes=-", 1000)).toEqual({ kind: "full" });
    expect(parseRange("bytes=5-2", 1000)).toEqual({ kind: "full" });
    expect(parseRange("bytes=0-1,5-9", 1000)).toEqual({ kind: "full" });
    expect(parseRange("items=0-1", 1000)).toEqual({ kind: "full" });
    expect(parseRange("bytes=a-b", 1000)).toEqual({ kind: "full" });
    expect(parseRange("bytes=99999999999999999999-", 1000)).toEqual({ kind: "full" });
  });

  it("prüft If-Range und If-None-Match", () => {
    expect(ifRangeMatches(null, '"a"', 0)).toBe(true);
    expect(ifRangeMatches('"a"', '"a"', 0)).toBe(true);
    expect(ifRangeMatches('"b"', '"a"', 0)).toBe(false);
    expect(ifRangeMatches('W/"a"', '"a"', 0)).toBe(false);
    expect(ifRangeMatches("Wed, 21 Oct 2015 07:28:00 GMT", '"a"', Date.parse("Wed, 21 Oct 2015 07:28:00 GMT") + 400)).toBe(true);
    expect(ifRangeMatches("Wed, 21 Oct 2015 07:28:00 GMT", '"a"', Date.parse("Wed, 21 Oct 2015 07:29:00 GMT"))).toBe(false);
    expect(ifRangeMatches("unsinn", '"a"', 0)).toBe(false);
    expect(ifNoneMatchMatches(null, '"a"')).toBe(false);
    expect(ifNoneMatchMatches('"x", W/"a"', '"a"')).toBe(true);
    expect(ifNoneMatchMatches("*", '"a"')).toBe(true);
    expect(ifNoneMatchMatches('"x"', '"a"')).toBe(false);
  });
});

describe("Ausliefern", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "thinkle-serve-"));
  const file = path.join(dir, "probe.m4a");
  writeFileSync(file, Buffer.from(Array.from({ length: 1000 }, (_, index) => index % 251)));
  const options = { file, contentType: "audio/mp4", filename: "abc.m4a", cacheControl: "private, max-age=3600, no-transform", etagSeed: "abc" };
  const headers = (values: Record<string, string>) => (name: string) => values[name] ?? null;

  it("antwortet mit 200, 206, 304, 416 und 404", async () => {
    const full = await planServe("GET", headers({}), options);
    expect(full).toMatchObject({ status: 200, hasBody: true });
    expect(full.headers).toMatchObject({
      "Content-Type": "audio/mp4",
      "Content-Length": "1000",
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": 'inline; filename="abc.m4a"',
      "Cache-Control": "private, max-age=3600, no-transform",
    });
    const etag = full.headers.ETag!;
    expect(etag).toMatch(/^"abc-3e8-[0-9a-f]+"$/);

    const part = await planServe("GET", headers({ range: "bytes=0-1" }), options);
    expect(part).toMatchObject({ status: 206, range: { start: 0, end: 1 }, hasBody: true });
    expect(part.headers).toMatchObject({ "Content-Range": "bytes 0-1/1000", "Content-Length": "2" });

    expect(await planServe("HEAD", headers({ range: "bytes=100-" }), options)).toMatchObject({ status: 206, hasBody: false });
    expect(await planServe("GET", headers({ "if-none-match": etag }), options)).toMatchObject({ status: 304, hasBody: false });
    const beyond = await planServe("GET", headers({ range: "bytes=1000-" }), options);
    expect(beyond.status).toBe(416);
    expect(beyond.headers["Content-Range"]).toBe("bytes */1000");
    // Veraltete Kennung bei If-Range: die ganze Datei.
    expect(await planServe("GET", headers({ range: "bytes=0-1", "if-range": '"alt"' }), options)).toMatchObject({ status: 200 });
    expect(await planServe("GET", headers({ range: "bytes=0-1", "if-range": etag }), options)).toMatchObject({ status: 206 });
    expect(await planServe("GET", headers({}), { ...options, file: path.join(dir, "fehlt.m4a") })).toMatchObject({ status: 404 });
    expect(await planServe("GET", headers({}), { ...options, file: dir })).toMatchObject({ status: 404 });
  });

  it("liefert genau die verlangten Bytes", async () => {
    const response = await serveFile(new Request("http://x/media/abc", { headers: { Range: "bytes=250-259" } }), options);
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 250-259/1000");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([250, 0, 1, 2, 3, 4, 5, 6, 7, 8]);

    const tail = await serveFile(new Request("http://x/media/abc", { headers: { Range: "bytes=-3" } }), options);
    expect([...new Uint8Array(await tail.arrayBuffer())]).toEqual([997 % 251, 998 % 251, 999 % 251]);

    const whole = await serveFile(new Request("http://x/media/abc"), options);
    expect(whole.status).toBe(200);
    expect((await whole.arrayBuffer()).byteLength).toBe(1000);

    const head = await serveFile(new Request("http://x/media/abc", { method: "HEAD" }), options);
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();

    const missing = await serveFile(new Request("http://x/media/abc"), { ...options, file: path.join(dir, "fehlt") });
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
  });

  // Größer als ein Lesestück (256 KB): erst dann bleibt beim Abbruch etwas offen.
  const big = path.join(realpathSync(dir), "gross.mp4");
  const bigBytes = Buffer.from(Array.from({ length: 700_000 }, (_, index) => (index * 7 + (index >> 8)) % 256));
  writeFileSync(big, bigBytes);
  const bigOptions = { ...options, file: big, contentType: "video/mp4", filename: "gross.mp4", etagSeed: "gross" };

  /** Offene Dateien dieses Prozesses, die auf `file` zeigen – so zählt es auch der Betrieb (Linux). */
  const canCountHandles = existsSync("/proc/self/fd");
  const openHandles = (file: string) =>
    readdirSync("/proc/self/fd").filter((fd) => {
      try {
        return readlinkSync(`/proc/self/fd/${fd}`) === file;
      } catch {
        return false;
      }
    }).length;
  const until = async (check: () => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
    return check();
  };

  it("liefert auch über mehrere Lesestücke genau die verlangten Bytes (Ende einschließlich)", async () => {
    const whole = await serveFile(new Request("http://x/media/gross"), bigOptions);
    expect(whole.status).toBe(200);
    expect(Buffer.from(await whole.arrayBuffer()).equals(bigBytes)).toBe(true);

    // Über die Grenze zweier Lesestücke hinweg.
    const across = await serveFile(new Request("http://x/media/gross", { headers: { Range: "bytes=262140-262150" } }), bigOptions);
    expect(across.status).toBe(206);
    expect(across.headers.get("content-range")).toBe("bytes 262140-262150/700000");
    expect(Buffer.from(await across.arrayBuffer()).equals(bigBytes.subarray(262140, 262151))).toBe(true);

    const rest = await serveFile(new Request("http://x/media/gross", { headers: { Range: "bytes=300000-" } }), bigOptions);
    expect(Buffer.from(await rest.arrayBuffer()).equals(bigBytes.subarray(300000))).toBe(true);

    const first = await serveFile(new Request("http://x/media/gross", { headers: { Range: "bytes=0-1" } }), bigOptions);
    expect([...new Uint8Array(await first.arrayBuffer())]).toEqual([bigBytes[0], bigBytes[1]]);

    const head = await serveFile(new Request("http://x/media/gross", { method: "HEAD", headers: { Range: "bytes=100-199" } }), bigOptions);
    expect(head.status).toBe(206);
    expect(head.body).toBeNull();
    expect(head.headers.get("content-range")).toBe("bytes 100-199/700000");
    if (canCountHandles) expect(await until(() => openHandles(big) === 0)).toBe(true);
  });

  it("öffnet die Datei nicht, wenn die Anfrage schon abgebrochen ist", async () => {
    const response = await serveFile(new Request("http://x/media/gross", { headers: { Range: "bytes=0-" }, signal: AbortSignal.abort() }), bigOptions);
    expect(response.status).toBe(499);
    expect(response.body).toBeNull();
    if (canCountHandles) {
      // Auch einen Augenblick später nicht: nichts wurde geöffnet.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(openHandles(big)).toBe(0);
    }
  });

  it.runIf(canCountHandles)("schließt die Datei, wenn die Anfrage vor dem ersten Lesen abbricht", async () => {
    const controller = new AbortController();
    const response = await serveFile(new Request("http://x/media/gross", { headers: { Range: "bytes=0-" }, signal: controller.signal }), bigOptions);
    expect(response.status).toBe(206);
    // Niemand liest den Körper – so sieht es aus, wenn der Browser gleich nach der Anfrage weg ist.
    expect(await until(() => openHandles(big) === 1)).toBe(true);
    controller.abort();
    expect(await until(() => openHandles(big) === 0)).toBe(true);

    // Dasselbe, wenn der Abbruch kommt, während die Datei noch geöffnet wird.
    const hasty = new AbortController();
    await serveFile(new Request("http://x/media/gross", { signal: hasty.signal }), bigOptions);
    hasty.abort();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(openHandles(big)).toBe(0);
  });

  it.runIf(canCountHandles)("schließt die Datei beim Abbruch mitten im Senden und wenn der Leser aufgibt", async () => {
    const controller = new AbortController();
    const aborted = await serveFile(new Request("http://x/media/gross", { signal: controller.signal }), bigOptions);
    const reader = aborted.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(openHandles(big)).toBe(1);
    controller.abort();
    expect(await until(() => openHandles(big) === 0)).toBe(true);
    // Der Rest kommt nicht mehr: der Strom endet mit einem Fehler statt mit falschen Daten.
    await expect(
      (async () => {
        for (;;) if ((await reader.read()).done) return "zu Ende";
      })(),
    ).rejects.toBeDefined();

    const given = await serveFile(new Request("http://x/media/gross"), bigOptions);
    const second = given.body!.getReader();
    await second.read();
    await second.cancel();
    expect(await until(() => openHandles(big) === 0)).toBe(true);
  });
});

// Die Anwendung schreibt eine fertige Datei nie um. Spielt aber jemand bei laufendem Server eine
// Sicherung zurück oder kopiert Dateien, darf die Antwort trotzdem nie anders lang sein als angekündigt.
describe("Ausliefern, während sich die Datei ändert", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "thinkle-wechsel-")));
  const SIZE = 900_000;
  const original = Buffer.from(Array.from({ length: SIZE }, (_, index) => (index * 13 + (index >> 9)) % 256));
  const FAKE = Buffer.from("HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nFALSCH");
  let count = 0;
  const fresh = () => {
    const file = path.join(dir, `aufnahme-${++count}.mp4`);
    writeFileSync(file, original);
    return { file, contentType: "video/mp4", filename: "x.mp4", cacheControl: "private, no-transform", etagSeed: "x" };
  };
  /** Liest den Körper zu Ende: wie viele Bytes kamen, und endete er sauber oder mit einem Fehler? */
  const drain = async (response: Response) => {
    const reader = response.body!.getReader();
    const parts: Uint8Array[] = [];
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) return { bytes: Buffer.concat(parts), failed: false };
        parts.push(next.value);
      }
    } catch {
      return { bytes: Buffer.concat(parts), failed: true };
    }
  };

  it("gekürzt: der Körper endet mit einem Fehler statt still zu kurz", async () => {
    const options = fresh();
    const response = await serveFile(new Request("http://x/media/x"), options);
    expect(response.headers.get(MEDIA_LENGTH_HEADER)).toBe(String(SIZE));
    truncateSync(options.file, 300_000);
    const seen = await drain(response);
    expect(seen.bytes.length).toBeLessThan(SIZE);
    expect(seen.failed).toBe(true);

    // Auch bei einem Bereich, der nun hinter dem Ende liegt.
    const second = fresh();
    const part = await serveFile(new Request("http://x/media/x", { headers: { Range: "bytes=600000-" } }), second);
    expect(part.status).toBe(206);
    truncateSync(second.file, 650_000);
    const tail = await drain(part);
    expect(tail.bytes.length).toBeLessThan(300_000);
    expect(tail.failed).toBe(true);
  });

  it("verlängert: es kommen genau die angekündigten Bytes, nie mehr", async () => {
    const options = fresh();
    const response = await serveFile(new Request("http://x/media/x"), options);
    appendFileSync(options.file, FAKE);
    const seen = await drain(response);
    expect(seen.failed).toBe(false);
    expect(seen.bytes.equals(original)).toBe(true);
  });

  it("ausgetauscht: Länge und Bytes stammen aus derselben Datei", async () => {
    for (const replacement of [original.subarray(0, 5000), Buffer.concat([original, FAKE])]) {
      const options = fresh();
      // Der Tausch geschieht, während die Antwort entsteht – zwischen „wie lang?“ und „öffnen“ hat
      // er keinen Platz mehr: beides geschieht an der geöffneten Datei.
      const other = path.join(dir, `ersatz-${count}.mp4`);
      writeFileSync(other, replacement);
      const pending = serveFile(new Request("http://x/media/x"), options);
      renameSync(other, options.file);
      const response = await pending;
      const seen = await drain(response);
      expect(seen.failed).toBe(false);
      expect(seen.bytes.length).toBe(Number(response.headers.get(MEDIA_LENGTH_HEADER)));
      expect(seen.bytes.equals(original) || seen.bytes.equals(replacement)).toBe(true);
    }
  });

  it("leere Datei: 200 mit Länge 0 und ohne Körper", async () => {
    const file = path.join(dir, "leer.mp4");
    writeFileSync(file, "");
    const response = await serveFile(new Request("http://x/media/x"), { ...fresh(), file });
    expect(response.status).toBe(200);
    expect(response.headers.get(MEDIA_LENGTH_HEADER)).toBe("0");
    expect((await response.arrayBuffer()).byteLength).toBe(0);
  });

  describe("auf der Leitung", () => {
    // Gesendet wird mit derselben Funktion, mit der Next.js den Körper eines Route Handlers absendet.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { pipeToNodeResponse } = require("next/dist/server/pipe-readable") as {
      pipeToNodeResponse: (body: ReadableStream<Uint8Array>, response: unknown) => Promise<void>;
    };
    let server: Server;
    let port = 0;
    /** Was der Test mit der Datei anstellt, sobald die Antwort steht und bevor ihr Körper gelesen wird. */
    let meddle: (file: string) => void = () => {};
    let served = fresh();

    beforeAll(async () => {
      installMediaContentLength();
      server = createServer((incoming, outgoing) => {
        void (async () => {
          const gone = new AbortController();
          outgoing.once("close", () => {
            if (!outgoing.writableFinished) gone.abort();
          });
          const response = await serveFile(new Request(`http://x${incoming.url}`, { method: incoming.method, signal: gone.signal }), served);
          meddle(served.file);
          outgoing.statusCode = response.status;
          // Wie Next.js: `Content-Length` wird nie durchgereicht, nur der eigene Kopf.
          response.headers.forEach((value, name) => {
            if (name !== "content-length") outgoing.appendHeader(name, value);
          });
          if (response.body) await pipeToNodeResponse(response.body, outgoing).catch(() => {});
          else outgoing.end();
        })();
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      port = (server.address() as AddressInfo).port;
    });

    afterAll(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });

    /**
     * Eine Anfrage auf einer rohen Verbindung. Ist die angekündigte Länge da (und kommt danach einen
     * Augenblick nichts mehr), folgt auf derselben Verbindung eine zweite: Was liest ein Client als
     * deren Antwort? Fertig ist die Beobachtung auch, wenn der Server trennt – oder nach drei
     * Sekunden, wenn weder das eine noch das andere geschieht (der Client hinge dann).
     */
    const observe = () =>
      new Promise<{ announced: number; body: number; closed: boolean; second: string | null }>((resolve) => {
        const socket = connect(port, "127.0.0.1");
        let buffer = Buffer.alloc(0);
        let secondFrom: number | null = null;
        let quiet: ReturnType<typeof setTimeout> | undefined;
        const first = () => {
          const headEnd = buffer.indexOf("\r\n\r\n") + 4;
          const announced = headEnd > 3 ? Number(/content-length: (\d+)/i.exec(buffer.subarray(0, headEnd).toString("latin1"))?.[1] ?? -1) : -1;
          return { announced, body: headEnd > 3 ? (secondFrom ?? buffer.length) - headEnd : 0 };
        };
        const finish = (closed: boolean) => {
          clearTimeout(quiet);
          clearTimeout(patience);
          const second = secondFrom === null ? null : (buffer.subarray(secondFrom).toString("latin1").split("\r\n")[0] ?? "");
          socket.destroy();
          resolve({ ...first(), closed, second });
        };
        const patience = setTimeout(() => finish(false), 3000);
        socket.on("data", (chunk: Buffer) => {
          buffer = Buffer.concat([buffer, chunk]);
          if (secondFrom !== null) {
            // Die Antwort auf die zweite Anfrage ist da, sobald ihre Kopfzeilen vollständig sind.
            if (buffer.indexOf("\r\n\r\n", secondFrom) >= 0) finish(false);
            return;
          }
          const { announced, body } = first();
          if (announced < 0 || body < announced) return;
          clearTimeout(quiet);
          quiet = setTimeout(() => {
            secondFrom = buffer.length;
            socket.write("HEAD /zwei HTTP/1.1\r\nHost: x\r\n\r\n");
          }, 300);
        });
        socket.on("close", () => finish(true));
        socket.on("error", () => {});
        socket.on("connect", () => socket.write("GET /eins HTTP/1.1\r\nHost: x\r\n\r\n"));
      });

    it("unverändert: Länge stimmt, die Verbindung bleibt brauchbar", async () => {
      served = fresh();
      meddle = () => {};
      const seen = await observe();
      expect(seen).toMatchObject({ announced: SIZE, body: SIZE, closed: false });
      expect(seen.second).toMatch(/^HTTP\/1\.1 200/);
    });

    it("gekürzt: der Server trennt die Verbindung, statt den Browser auf den Rest warten zu lassen", async () => {
      served = fresh();
      meddle = (file) => truncateSync(file, 300_000);
      const seen = await observe();
      expect(seen.announced).toBe(SIZE);
      expect(seen.body).toBeLessThan(SIZE);
      expect(seen.closed).toBe(true);
    });

    it("verlängert: hinter der angekündigten Länge steht nichts, die nächste Antwort ist die echte", async () => {
      served = fresh();
      meddle = (file) => appendFileSync(file, FAKE);
      const seen = await observe();
      expect(seen).toMatchObject({ announced: SIZE, body: SIZE, closed: false });
      expect(seen.second).toMatch(/^HTTP\/1\.1 200/);
    });
  });
});

describe("Länge der Antwort (Content-Length)", () => {
  let server: Server;
  let port = 0;

  beforeAll(async () => {
    installMediaContentLength();
    // Ein zweites Einrichten darf nichts doppelt umbiegen.
    installMediaContentLength();
    // Der Server sendet so, wie Next.js die Antwort eines Route Handlers absendet: Kopfzeilen
    // anhängen, absenden, den Körper in Stücken schreiben – `Content-Length` setzt er nie selbst.
    server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://x");
      response.statusCode = url.pathname === "/bereich" ? 206 : 200;
      response.appendHeader("content-type", "video/mp4");
      const marked = url.searchParams.get("laenge");
      if (marked !== null) response.appendHeader(MEDIA_LENGTH_HEADER.toLowerCase(), marked);
      if (request.method === "HEAD") {
        response.end();
        return;
      }
      response.flushHeaders();
      response.write(Buffer.alloc(3, 1));
      setTimeout(() => {
        response.write(Buffer.alloc(2, 2));
        response.end();
      }, 5);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const ask = (method: string, target: string) =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; bytes: number }>((resolve, reject) => {
      const outgoing = httpRequest({ host: "127.0.0.1", port, path: target, method, agent: false }, (incoming) => {
        let bytes = 0;
        incoming.on("data", (chunk: Buffer) => (bytes += chunk.length));
        incoming.on("end", () => resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, bytes }));
        incoming.on("error", reject);
      });
      outgoing.on("error", reject);
      outgoing.end();
    });

  it("macht aus dem eigenen Kopf die Länge – bei 200, 206 und HEAD", async () => {
    for (const target of ["/?laenge=5", "/bereich?laenge=5"]) {
      const answer = await ask("GET", target);
      expect(answer.status).toBe(target.startsWith("/bereich") ? 206 : 200);
      expect(answer.headers["content-length"]).toBe("5");
      expect(answer.headers["transfer-encoding"]).toBeUndefined();
      expect(answer.headers[MEDIA_LENGTH_HEADER.toLowerCase()]).toBeUndefined();
      expect(answer.bytes).toBe(5);
    }
    const head = await ask("HEAD", "/?laenge=700000");
    expect(head.headers["content-length"]).toBe("700000");
    expect(head.headers["transfer-encoding"]).toBeUndefined();
    expect(head.headers[MEDIA_LENGTH_HEADER.toLowerCase()]).toBeUndefined();
    expect(head.bytes).toBe(0);
  });

  it("lässt Antworten ohne den Kopf, wie sie sind, und übernimmt nur saubere Zahlen", async () => {
    const plain = await ask("GET", "/");
    expect(plain.headers["content-length"]).toBeUndefined();
    expect(plain.headers["transfer-encoding"]).toBe("chunked");
    expect(plain.bytes).toBe(5);

    for (const bad of ["abc", "-5", "5,5", ""]) {
      const answer = await ask("GET", `/?laenge=${encodeURIComponent(bad)}`);
      expect(answer.headers["content-length"], bad).toBeUndefined();
      expect(answer.headers[MEDIA_LENGTH_HEADER.toLowerCase()], bad).toBeUndefined();
      expect(answer.bytes, bad).toBe(5);
    }
  });

  it("bekommt die Länge von der Auslieferung: die des Bereichs, nicht der Datei", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "thinkle-length-"));
    const file = path.join(dir, "probe.m4a");
    writeFileSync(file, Buffer.alloc(1000, 7));
    const options = { file, contentType: "audio/mp4", filename: "abc.m4a", cacheControl: "private, no-cache, no-transform", etagSeed: "abc" };
    const header = (values: Record<string, string>) => (name: string) => values[name] ?? null;
    expect((await planServe("GET", header({}), options)).headers[MEDIA_LENGTH_HEADER]).toBe("1000");
    expect((await planServe("GET", header({ range: "bytes=0-1" }), options)).headers[MEDIA_LENGTH_HEADER]).toBe("2");
    expect((await planServe("GET", header({ range: "bytes=-300" }), options)).headers[MEDIA_LENGTH_HEADER]).toBe("300");
    expect((await planServe("HEAD", header({ range: "bytes=100-199" }), options)).headers[MEDIA_LENGTH_HEADER]).toBe("100");
    // Ohne Körper keine Länge: 304, 416 und 404.
    const etag = (await planServe("GET", header({}), options)).headers.ETag!;
    expect((await planServe("GET", header({ "if-none-match": etag }), options)).headers[MEDIA_LENGTH_HEADER]).toBeUndefined();
    expect((await planServe("GET", header({ range: "bytes=1000-" }), options)).headers[MEDIA_LENGTH_HEADER]).toBeUndefined();
    expect((await planServe("GET", header({}), { ...options, file: path.join(dir, "fehlt") })).headers[MEDIA_LENGTH_HEADER]).toBeUndefined();
  });
});

describe("Ist ffmpeg da?", () => {
  it("prüft ein „fehlt“ nach einer Minute neu – ein „da“ gilt für den ganzen Serverprozess", async () => {
    const originalPath = process.env.PATH;
    const start = Date.now();
    expect(ffmpegKnown()).toBeNull();
    try {
      // So sieht ein Server aus, auf dem die Programme nicht installiert sind.
      process.env.PATH = path.join(tmpdir(), "hier-gibt-es-kein-ffmpeg");
      expect(await ffmpegAvailable(start)).toBe(false);
      expect(ffmpegKnown()).toBe(false);
    } finally {
      process.env.PATH = originalPath;
    }
    // Inzwischen installiert: innerhalb der Minute bleibt es beim alten Ergebnis …
    expect(await ffmpegAvailable(start + 59_000)).toBe(false);
    // … danach wird neu nachgesehen.
    const installed = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
    expect(await ffmpegAvailable(start + 61_000)).toBe(installed);
    expect(ffmpegKnown()).toBe(installed);

    if (installed) {
      try {
        process.env.PATH = path.join(tmpdir(), "hier-gibt-es-kein-ffmpeg");
        expect(await ffmpegAvailable(start + 3_600_000)).toBe(true);
      } finally {
        process.env.PATH = originalPath;
      }
    }
  });
});

describe("Regeln und Namen", () => {
  it("nimmt die Grenzen aus der Konfiguration", () => {
    expect(maxSeconds("audio")).toBe(limits.audioSeconds);
    expect(maxSeconds("video")).toBe(limits.videoSeconds);
    expect(maxBytes("audio")).toBe(limits.audioBytes);
    expect(maxBytes("video")).toBe(limits.videoBytes);
    expect(durationCapSeconds("audio")).toBe(limits.audioSeconds + DURATION_TOLERANCE_MS / 1000);
    expect(maxDurationText("audio")).toBe("3\u00a0Minuten");
    expect(maxDurationText("video")).toBe("2\u00a0Minuten");
    expect(maxBytesText("audio")).toBe("20\u00a0MB");
    expect(isMediaKind("audio")).toBe(true);
    expect(isMediaKind("essay")).toBe(false);
  });

  it("baut Adressen und Dateinamen nur aus der Kennung", () => {
    expect(mediaUrl("abc234def567gh")).toBe("/media/abc234def567gh");
    expect(posterUrl("abc234def567gh")).toBe("/media/abc234def567gh/poster");
    expect(mediaStatusUrl("abc234def567gh")).toBe("/api/media/abc234def567gh");
    expect(uploadUrl("video")).toBe("/api/media?kind=video");
    expect(isMediaId("abc234def567gh")).toBe(true);
    expect(isMediaId("../../etc/passwd")).toBe(false);
    expect(isMediaId("ABC234DEF567GH")).toBe(false);
    expect(isMediaId("")).toBe(false);
    const id = "abc234def567gh";
    for (const key of [originalKey(id, "webm"), originalKey(id, "mp4"), playableKey(id, "audio"), playableKey(id, "video"), posterKey(id), partKey(id, "up"), partKey(id, "out"), partKey(id, "pic")]) {
      expect(mediaPath(key).endsWith(key)).toBe(true);
    }
    expect(() => mediaPath("../geheim")).toThrow();
  });

  it("plant die Umwandlung", () => {
    const base: ProbeResult = { durationSec: 10, sizeBytes: 1_000_000, tagNames: [] };
    const h264 = { codec: "h264", profile: "High", pixFmt: "yuv420p", width: 1280, height: 720, fps: 30, rotation: 0 };
    expect(planNormalization("audio", { ...base, audio: { codec: "opus", channels: 1 } })).toEqual({ copyVideo: false, audioChannels: 1 });
    expect(planNormalization("audio", { ...base, audio: { codec: "aac", channels: 6 } })).toEqual({ copyVideo: false, audioChannels: 2 });
    expect(planNormalization("video", { ...base, video: h264, audio: { codec: "aac", channels: 1 } })).toEqual({ copyVideo: true, audioChannels: 1 });
    expect(planNormalization("video", { ...base, video: { ...h264, width: 1920, height: 1080 } })).toEqual({ copyVideo: false, audioChannels: 0 });
    expect(planNormalization("video", { ...base, video: { ...h264, codec: "vp9" } }).copyVideo).toBe(false);
    expect(planNormalization("video", { ...base, video: { ...h264, pixFmt: "yuv420p10le" } }).copyVideo).toBe(false);
    expect(planNormalization("video", { ...base, sizeBytes: 50_000_000, video: h264 }).copyVideo).toBe(false);
    const code = (run: () => unknown) => {
      try {
        run();
        return null;
      } catch (error) {
        return error instanceof MediaRejectedError ? error.code : "anderer Fehler";
      }
    };
    expect(code(() => planNormalization("audio", base))).toBe("no-audio");
    expect(code(() => planNormalization("video", { ...base, audio: { codec: "aac" } }))).toBe("no-video");
    expect(code(() => planNormalization("audio", { ...base, durationSec: limits.audioSeconds + 4, audio: { codec: "aac" } }))).toBe("too-long");
    expect(code(() => planNormalization("audio", { ...base, durationSec: limits.audioSeconds + 2, audio: { codec: "aac" } }))).toBeNull();
    expect(code(() => planNormalization("video", { ...base, video: { ...h264, width: 7680, height: 4320 } }))).toBe("frame-too-large");
  });

  it("ruft ffmpeg nur mit lokalen Dateien, erzwungenem Format und ohne Metadaten auf", () => {
    const args = buildNormalizeArgs("video", { copyVideo: false, audioChannels: 1 }, "/data/media/in.webm", "matroska", "/data/media/out.part");
    const input = args.indexOf("-i");
    expect(args.slice(0, input + 2)).toEqual(["-hide_banner", "-nostdin", "-loglevel", "error", "-protocol_whitelist", "file", "-y", "-f", "matroska", "-i", "file:/data/media/in.webm"]);
    expect(args.join(" ")).toContain("-map_metadata -1");
    expect(args.join(" ")).toContain("-map 0:v:0 -map 0:a:0?");
    expect(args.join(" ")).toContain("-c:v libx264");
    expect(args.join(" ")).toContain("-movflags +faststart -f mp4 file:/data/media/out.part");
    expect(args[args.indexOf("-t") + 1]).toBe(String(limits.videoSeconds + DURATION_TOLERANCE_MS / 1000 + 1));
    const audio = buildNormalizeArgs("audio", { copyVideo: false, audioChannels: 2 }, "/in", "wav", "/out");
    expect(audio.join(" ")).toContain("-map 0:a:0 -vn");
    expect(audio.join(" ")).toContain("-c:a aac -b:a 128k -ac 2 -ar 48000");
    expect(audio.join(" ")).not.toContain("libx264");
  });
});

describe("Wellenform", () => {
  it("verdichtet rohen Ton zu Werten zwischen 0 und 1", () => {
    const samples = 8000;
    const pcm = Buffer.alloc(samples * 2);
    // erste Hälfte leise, zweite laut
    for (let index = 0; index < samples; index++) pcm.writeInt16LE(Math.round(Math.sin(index / 5) * (index < samples / 2 ? 3000 : 30000)), index * 2);
    const peaks = peaksFromPcm16(new Uint8Array(pcm));
    expect(peaks).toHaveLength(PEAK_COUNT);
    expect(Math.max(...peaks)).toBe(1);
    expect(peaks[10]!).toBeGreaterThan(0.05);
    expect(peaks[10]!).toBeLessThan(0.15);
    expect(peaks[80]!).toBeGreaterThan(0.9);
    expect(peaksFromPcm16(new Uint8Array(0))).toEqual([]);
    // ungerade Länge und versetzter Puffer
    expect(peaksFromPcm16(new Uint8Array(pcm.buffer, pcm.byteOffset + 2, 1001), 4)).toHaveLength(4);
  });

  it("bläst Stille nicht auf und rundet", () => {
    expect(normalizePeaks([0.001, 0.002, 0])).toEqual([0.02, 0.04, 0]);
    expect(normalizePeaks([0.5, 0.25, Number.NaN])).toEqual([1, 0.5, 0]);
    expect(peaksFromLevels([0.1, 0.9, 0.2, 0.3], 2)).toEqual([1, 0.33]);
    expect(peaksFromLevels([], 4)).toEqual([]);
  });

  it("passt die Zahl der Balken an", () => {
    expect(resamplePeaks([0, 1, 0.5, 0.25], 2)).toEqual([1, 0.5]);
    expect(resamplePeaks([0.5], 3)).toEqual([0.5, 0.5, 0.5]);
    expect(resamplePeaks([], 3, 0.1)).toEqual([0.1, 0.1, 0.1]);
    expect(resamplePeaks([0, 0], 2, 0.08)).toEqual([0.08, 0.08]);
    expect(resamplePeaks([1], 0)).toEqual([]);
  });

  it("prüft gespeicherte Werte", () => {
    expect(cleanPeaks([0, 0.5, 2, -1])).toEqual([0, 0.5, 1, 0]);
    expect(cleanPeaks(null)).toBeNull();
    expect(cleanPeaks([])).toBeNull();
    expect(cleanPeaks([0.1, "x"])).toBeNull();
    expect(cleanPeaks([Number.NaN])).toBeNull();
    expect(cleanPeaks(new Array(500).fill(0.1))).toBeNull();
  });
});

describe("Aufnahmeformat im Browser", () => {
  it("fragt den Browser und bevorzugt AAC/H.264 in MP4", () => {
    const safari = (type: string) => type.includes("mp4");
    const chromiumLinux = (type: string) => type.startsWith("audio/webm") || type.startsWith("video/webm") || type === "audio/mp4" || type === "video/mp4";
    const firefox = (type: string) => type === "audio/ogg;codecs=opus" || type === "audio/webm;codecs=opus" || type === "video/webm;codecs=vp8,opus" || type === "video/webm";
    expect(pickRecordingFormat("audio", safari)).toEqual({ mimeType: "audio/mp4;codecs=mp4a.40.2", container: "mp4" });
    expect(pickRecordingFormat("video", safari).container).toBe("mp4");
    // Chromium unter Linux sagt zu bloßem „audio/mp4“ ja, würde aber Opus hineinschreiben: WebM gewinnt.
    expect(pickRecordingFormat("audio", chromiumLinux)).toEqual({ mimeType: "audio/webm;codecs=opus", container: "webm" });
    expect(pickRecordingFormat("video", chromiumLinux).mimeType).toBe("video/webm;codecs=vp9,opus");
    expect(pickRecordingFormat("video", firefox).mimeType).toBe("video/webm;codecs=vp8,opus");
    expect(pickRecordingFormat("audio", () => false)).toEqual({ mimeType: "", container: "unknown" });
    // Ohne MediaRecorder (Node) gilt nichts als unterstützt.
    expect(pickRecordingFormat("audio").mimeType).toBe("");
  });

  it("leitet den Typ des Blobs ab", () => {
    expect(blobTypeFor("video", "video/webm;codecs=vp9,opus", "")).toBe("video/webm");
    expect(blobTypeFor("audio", "", "audio/mp4;codecs=mp4a.40.2")).toBe("audio/mp4");
    expect(blobTypeFor("audio", "", "")).toBe("audio/mp4");
    expect(blobTypeFor("video", "", "")).toBe("video/mp4");
  });
});

describe("Zu lange Dateien vor dem Hochladen erkennen", () => {
  it("lehnt nur ab, was sicher zu lang ist – nie, weil die Länge unbekannt ist", () => {
    expect(exceedsMaxDuration("video", limits.videoSeconds + 10)).toBe(true);
    expect(exceedsMaxDuration("audio", limits.audioSeconds + 10)).toBe(true);
    // Der Spielraum gilt wie auf dem Server.
    expect(exceedsMaxDuration("video", limits.videoSeconds + DURATION_TOLERANCE_MS / 1000)).toBe(false);
    expect(exceedsMaxDuration("video", limits.videoSeconds)).toBe(false);
    // Safari und frische WebM-Dateien nennen oft keine Länge: dann entscheidet der Server.
    expect(exceedsMaxDuration("video", null)).toBe(false);
    expect(exceedsMaxDuration("video", Number.POSITIVE_INFINITY)).toBe(false);
    expect(exceedsMaxDuration("audio", Number.NaN)).toBe(false);
  });

  it("nennt in der Meldung die Grenze – und die Länge, wenn sie bekannt ist", () => {
    expect(tooLongMessage("video", 130_000)).toBe("Das Video ist 2:10 lang. Erlaubt sind höchstens 2\u00a0Minuten – wähle ein kürzeres.");
    expect(tooLongMessage("audio", 310_000)).toBe("Die Aufnahme ist 5:10 lang. Erlaubt sind höchstens 3\u00a0Minuten – wähle eine kürzere.");
    expect(tooLongMessage("video")).toContain("höchstens 2\u00a0Minuten");
    expect(tooLongMessage("audio")).toContain("höchstens 3\u00a0Minuten");
    expect(tooLongMessage("audio")).toMatch(/länger als erlaubt/);
    for (const text of [tooLongMessage("video"), tooLongMessage("audio"), tooLongMessage("video", 130_000)]) expect(text).not.toContain("!");
  });

  it("unterscheidet „vom Server abgelehnt“ von „nicht hochgeladen“", () => {
    expect(new UploadError("unsupported-type", "x", 415).declined).toBe(true);
    expect(new UploadError("rejected", "x", 403).declined).toBe(true);
    // Nie gesendet (leer, zu groß) oder unterwegs gescheitert: nicht „abgelehnt“.
    expect(new UploadError("rejected", "x").declined).toBe(false);
    expect(new UploadError("too-large", "x", 413).declined).toBe(false);
    expect(new UploadError("network", "x").declined).toBe(false);
    expect(new UploadError("server", "x", 500).declined).toBe(false);
    expect(new UploadError("rate-limited", "x", 429).declined).toBe(false);
    expect(new UploadError("unauthorized", "x", 401).declined).toBe(false);
  });
});

describe("Aufnahmen verwerfen", () => {
  /** Zeichnet auf, was der Browser an den Server schicken würde. */
  function watchFetch() {
    const calls: Array<{ url: string; method?: string; keepalive?: boolean }> = [];
    const cancelled: string[] = [];
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, keepalive: init?.keepalive });
      return Promise.resolve({
        body: {
          cancel: () => {
            cancelled.push(url);
            return Promise.resolve();
          },
        },
      });
    });
    return { calls, cancelled };
  }
  afterEach(() => vi.unstubAllGlobals());

  it("schickt das Löschen so, dass es auch beim Verlassen der Seite ankommt, und verwirft die Antwort", async () => {
    const { calls, cancelled } = watchFetch();
    discardRecording("ungeteilt1aufnahme");
    expect(calls).toEqual([{ url: "/api/media/ungeteilt1aufnahme", method: "DELETE", keepalive: true }]);
    await Promise.resolve();
    await Promise.resolve();
    expect(cancelled).toEqual(["/api/media/ungeteilt1aufnahme"]);
  });

  it("fragt für dieselbe Aufnahme nur einmal", () => {
    const { calls } = watchFetch();
    discardRecording("ungeteilt2aufnahme");
    discardRecording("ungeteilt2aufnahme");
    expect(calls).toHaveLength(1);
  });

  it("löscht nie eine Aufnahme, die geteilt ist oder gerade geteilt wird", () => {
    const { calls } = watchFetch();
    keepRecording("geteilt1aufnahme");
    discardRecording("geteilt1aufnahme");
    expect(calls).toEqual([]);
    // Lehnt der Server das Teilen ab, ist sie wieder ungeteilt – und lässt sich verwerfen.
    keepRecording("abgelehnt1aufnahme");
    discardRecording("abgelehnt1aufnahme");
    releaseRecording("abgelehnt1aufnahme");
    discardRecording("abgelehnt1aufnahme");
    expect(calls).toEqual([{ url: "/api/media/abgelehnt1aufnahme", method: "DELETE", keepalive: true }]);
  });
});

describe("Hochladen abbrechen (verwerfen, während die Aufnahme unterwegs ist)", () => {
  /** Die Anfrage des Browsers – der Test bestimmt, wann die Bytes draußen sind und wann der Server antwortet. */
  class FakeXhr {
    static last: FakeXhr | null = null;
    upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null; onload: (() => void) | null } = { onprogress: null, onload: null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    responseType = "";
    responseText = "";
    status = 0;
    aborted = false;
    constructor() {
      FakeXhr.last = this;
    }
    open(): void {}
    setRequestHeader(): void {}
    send(): void {}
    abort(): void {
      this.aborted = true;
      this.onabort?.();
    }
    /** Alle Bytes sind hinaus. */
    sent(): void {
      this.upload.onload?.();
    }
    /** Der Server antwortet. */
    answer(status: number, body: unknown): void {
      this.status = status;
      this.responseText = JSON.stringify(body);
      this.onload?.();
    }
  }
  const deletes: string[] = [];
  function start() {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") deletes.push(url);
      return Promise.resolve({ body: null });
    });
    const controller = new AbortController();
    const outcome = uploadRecording(new Blob(["eine Aufnahme"]), { kind: "audio", signal: controller.signal }).then(
      (uploaded) => `angenommen:${uploaded.id}`,
      (error: unknown) => (error instanceof UploadError ? error.code : "anderer Fehler"),
    );
    return { controller, outcome, xhr: FakeXhr.last! };
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    deletes.length = 0;
  });

  it("solange noch gesendet wird: die Anfrage bricht ab, beim Server liegt nichts", async () => {
    const { controller, outcome, xhr } = start();
    controller.abort();
    expect(xhr.aborted).toBe(true);
    expect(await outcome).toBe("aborted");
    expect(deletes).toEqual([]);
  });

  it("nachdem alles gesendet ist: die Antwort wird abgewartet und die Aufnahme dann gelöscht – ihre Kennung kennt der Browser erst mit der Antwort", async () => {
    const { controller, outcome, xhr } = start();
    xhr.sent();
    controller.abort();
    // Für den Rekorder ist das Hochladen sofort abgebrochen – die Anfrage selbst läuft weiter.
    expect(await outcome).toBe("aborted");
    expect(xhr.aborted).toBe(false);
    expect(deletes).toEqual([]);
    xhr.answer(201, { id: "unterwegsverworfen1", kind: "audio", status: "uploaded" });
    expect(deletes).toEqual(["/api/media/unterwegsverworfen1"]);
    await whenDiscarded();
  });

  it("nachdem alles gesendet ist, lehnt der Server ab oder die Verbindung reißt: nichts zu löschen, kein Fehler", async () => {
    const refused = start();
    refused.xhr.sent();
    refused.controller.abort();
    refused.xhr.answer(415, { error: "Dieses Format geht nicht.", code: "unsupported-type" });
    expect(await refused.outcome).toBe("aborted");
    const lost = start();
    lost.xhr.sent();
    lost.controller.abort();
    lost.xhr.onerror?.();
    expect(await lost.outcome).toBe("aborted");
    expect(deletes).toEqual([]);
  });

  it("ohne Abbruch bleibt alles wie zuvor: die Antwort des Servers ist das Ergebnis", async () => {
    const { outcome, xhr } = start();
    xhr.sent();
    xhr.answer(201, { id: "angenommen1aufnahme", kind: "audio", status: "uploaded" });
    expect(await outcome).toBe("angenommen:angenommen1aufnahme");
    expect(deletes).toEqual([]);
  });
});

describe("Erst weiter, wenn das Löschen beantwortet ist (Abmelden mit einer Aufnahme)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("whenDiscarded wartet auf jede Löschanfrage, die unterwegs ist – auch auf eine, die scheitert", async () => {
    const answers: Array<() => void> = [];
    vi.stubGlobal("fetch", () => new Promise((resolve, reject) => answers.push(answers.length === 0 ? () => resolve({ body: null }) : () => reject(new TypeError("Failed to fetch")))));
    let done = false;
    discardRecording("wartet1aufnahme");
    discardRecording("wartet2aufnahme");
    void whenDiscarded().then(() => {
      done = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(done).toBe(false);
    answers[0]!();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(done).toBe(false);
    answers[1]!();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(done).toBe(true);
    // Nichts unterwegs: sofort.
    await whenDiscarded();
  });
});

describe("Verwerfen im Funkloch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("scheitert das Löschen am Netz, wird es nachgeholt, sobald der Browser wieder online ist – einmal je Aufnahme", async () => {
    const calls: string[] = [];
    let offline = true;
    vi.stubGlobal("fetch", (url: string) => {
      // Nur die Aufnahmen dieses Tests: Was frühere Tests dieser Datei nicht loswurden, wartet im selben Modul mit.
      if (url.includes("funkloch")) calls.push(url);
      return offline ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve({ body: null });
    });
    const listeners: Array<() => void> = [];
    vi.stubGlobal("window", { addEventListener: (type: string, listener: () => void) => void (type === "online" && listeners.push(listener)) });

    discardRecording("funkloch1aufnahme");
    discardRecording("funkloch2aufnahme");
    await whenDiscarded();
    expect(calls).toEqual(["/api/media/funkloch1aufnahme", "/api/media/funkloch2aufnahme"]);
    // Ein Zuhörer für beide – und solange das Netz fehlt, geht nichts weiter hinaus.
    expect(listeners).toHaveLength(1);

    // Das Netz ist zurück, aber die Anfrage scheitert noch einmal: Es bleibt beim Warten.
    listeners.shift()!();
    await whenDiscarded();
    expect(calls).toHaveLength(4);
    expect(listeners).toHaveLength(1);

    // Eine davon wird inzwischen doch geteilt: sie bleibt stehen.
    keepRecording("funkloch2aufnahme");
    offline = false;
    listeners.shift()!();
    await whenDiscarded();
    expect(calls.slice(4)).toEqual(["/api/media/funkloch1aufnahme"]);
    expect(listeners).toEqual([]);
    // Erledigt ist erledigt.
    discardRecording("funkloch1aufnahme");
    expect(calls).toHaveLength(5);
  });
});

describe("Länge einer Datei im Browser lesen", () => {
  type Listener = () => void;
  /** Ein Medienelement, wie es der Browser liefert – hier bestimmt der Test, was es meldet. */
  function fakeElement(behave: (element: { duration: number; fire(type: string): void }) => void) {
    const listeners = new Map<string, Listener[]>();
    const element = {
      duration: Number.NaN,
      preload: "",
      muted: false,
      src: "",
      addEventListener(type: string, listener: Listener) {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      removeEventListener(type: string, listener: Listener) {
        listeners.set(type, (listeners.get(type) ?? []).filter((entry) => entry !== listener));
      },
      removeAttribute(name: string) {
        if (name === "src") element.src = "";
      },
      setAttribute() {},
      load() {
        if (element.src) queueMicrotask(() => behave(element));
      },
      fire(type: string) {
        for (const listener of [...(listeners.get(type) ?? [])]) listener();
      },
    };
    return element;
  }

  function stubBrowser(behave: Parameters<typeof fakeElement>[0]) {
    const created: string[] = [];
    const revoked: string[] = [];
    vi.stubGlobal("document", { createElement: (tag: string) => (created.push(tag), fakeElement(behave)) });
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:probe");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(String(url)));
    return { created, revoked };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const file = new Blob([new Uint8Array(16)], { type: "video/mp4" });

  it("liefert die Sekunden und gibt die Blob-Adresse wieder frei", async () => {
    const { created, revoked } = stubBrowser((element) => {
      element.duration = 130.4;
      element.fire("loadedmetadata");
    });
    await expect(readDurationSeconds(file, "video")).resolves.toBe(130.4);
    expect(created).toEqual(["video"]);
    expect(revoked).toEqual(["blob:probe"]);
  });

  it("liefert nichts, wenn der Browser die Datei nicht lesen kann oder keine Länge nennt", async () => {
    stubBrowser((element) => element.fire("error"));
    await expect(readDurationSeconds(file, "video")).resolves.toBeNull();
    vi.restoreAllMocks();

    const { revoked } = stubBrowser((element) => {
      element.duration = Number.POSITIVE_INFINITY;
      element.fire("loadedmetadata");
    });
    await expect(readDurationSeconds(file, "audio")).resolves.toBeNull();
    expect(revoked).toEqual(["blob:probe"]);
  });

  it("wartet nicht ewig: nach der Frist geht es ohne Länge weiter", async () => {
    vi.useFakeTimers();
    const { revoked } = stubBrowser(() => {});
    const pending = readDurationSeconds(file, "video", 3000);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(pending).resolves.toBeNull();
    expect(revoked).toEqual(["blob:probe"]);
  });

  it("liefert nichts, wo es kein Dokument gibt", async () => {
    await expect(readDurationSeconds(file, "video")).resolves.toBeNull();
  });
});

describe("Wischen über die Wellenform", () => {
  it("spult erst nach einer klar waagrechten Bewegung", () => {
    expect(swipeIntent(0, 0)).toBeNull();
    expect(swipeIntent(SEEK_SLOP_PX, 0)).toBeNull();
    expect(swipeIntent(SEEK_SLOP_PX + 1, 2)).toBe("seek");
    expect(swipeIntent(-30, 6)).toBe("seek");
  });

  it("überlässt eine senkrechte Bewegung der Seite", () => {
    // Der Daumen rollt den Strom: 144 px nach oben, kaum zur Seite.
    expect(swipeIntent(1, -144)).toBe("scroll");
    expect(swipeIntent(0, SEEK_SLOP_PX + 1)).toBe("scroll");
    // Schräg, aber mehr senkrecht als waagrecht: rollen.
    expect(swipeIntent(12, -20)).toBe("scroll");
    expect(swipeIntent(3, -5)).toBeNull();
  });
});

describe("Hält der Rekorder etwas, das beim Schließen verloren ginge?", () => {
  it("ja, solange aufgenommen wird – auch im Augenblick des Stoppens", () => {
    expect(holdsRecording("recording", "idle")).toBe(true);
    expect(holdsRecording("finishing", "idle")).toBe(true);
  });

  it("ja, sobald mit einer fertigen Aufnahme etwas geschieht oder geschah – auch wenn es scheiterte", () => {
    for (const status of ["uploading", "processing", "ready", "failed"] as const) {
      expect(holdsRecording("idle", status)).toBe(true);
      expect(holdsRecording("ready", status)).toBe(true);
    }
  });

  it("nein am Anfang, bei der Frage nach der Erlaubnis und mit nur eingeschalteter Kamera", () => {
    expect(holdsRecording("idle", "idle")).toBe(false);
    expect(holdsRecording("requesting", "idle")).toBe(false);
    expect(holdsRecording("ready", "idle")).toBe(false);
  });
});

describe("Läuft gerade eine Aufnahme? Solange bleibt die Form (Text, Audio, Video), wie sie ist", () => {
  it("ja, während aufgenommen wird und im Augenblick des Stoppens", () => {
    expect(isCapturing("recording")).toBe(true);
    expect(isCapturing("finishing")).toBe(true);
  });

  it("nein davor und danach: am Anfang, bei der Frage nach der Erlaubnis, mit eingeschalteter Kamera", () => {
    expect(isCapturing("idle")).toBe(false);
    expect(isCapturing("requesting")).toBe(false);
    expect(isCapturing("ready")).toBe(false);
  });

  it("was läuft, ginge beim Schließen auch verloren", () => {
    for (const phase of ["idle", "requesting", "ready", "recording", "finishing"] as const) {
      if (isCapturing(phase)) expect(holdsRecording(phase, "idle")).toBe(true);
    }
  });
});
