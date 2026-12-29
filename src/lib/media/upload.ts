import { discardBody } from "@/lib/fetch";

import { isMediaStatusResponse, type MediaErrorCode, type MediaStatusResponse } from "./api";
import { maxBytes, maxBytesText, type MediaKind } from "./rules";
import { mediaStatusUrl, uploadUrl } from "./urls";

/**
 * Hochladen einer Aufnahme aus dem Browser – mit Fortschritt, Abbruch und neuem Versuch.
 *
 * XMLHttpRequest statt fetch: nur `xhr.upload.onprogress` meldet in jedem Browser, wie viel
 * schon gesendet ist. Der Blob geht als roher Körper (kein FormData), damit der Server ihn direkt
 * auf die Platte schreiben kann. `X-Upload-Length` lässt den Server erkennen, wenn unterwegs
 * etwas abgeschnitten wurde.
 */
export type UploadErrorCode = "aborted" | "network" | "stalled" | "too-large" | "unsupported-type" | "unauthorized" | "rate-limited" | "server" | "rejected";

export class UploadError extends Error {
  constructor(
    readonly code: UploadErrorCode,
    message: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = "UploadError";
  }

  /** Lohnt ein weiterer Versuch mit derselben Aufnahme? */
  get retryable(): boolean {
    return this.code === "network" || this.code === "stalled" || this.code === "server" || this.code === "rate-limited";
  }

  /**
   * Hat der Server die Datei bekommen und abgelehnt (falsches Format, nicht erlaubt)? Dann ist sie
   * „nicht angenommen“ – im Unterschied zu allem, was gar nicht oder nicht ganz ankam.
   */
  get declined(): boolean {
    return this.status > 0 && (this.code === "unsupported-type" || this.code === "rejected");
  }
}

const MESSAGES: Record<Exclude<UploadErrorCode, "too-large">, string> = {
  aborted: "Das Hochladen wurde abgebrochen.",
  network: "Die Verbindung ist abgebrochen. Prüf dein Netz und versuch es noch einmal – die Aufnahme ist noch da.",
  stalled: "Das Hochladen kommt nicht voran. Prüf dein Netz und versuch es noch einmal – die Aufnahme ist noch da.",
  "unsupported-type": "Dieses Dateiformat können wir nicht verarbeiten. Nimm die Thinkle hier auf oder wähle eine MP4-, M4A-, MP3-, WAV- oder WebM-Datei.",
  unauthorized: "Du bist nicht mehr angemeldet. Melde dich an und versuch es noch einmal.",
  "rate-limited": "Das waren viele Aufnahmen in kurzer Zeit. Warte einen Moment und versuch es dann noch einmal.",
  server: "Der Server konnte die Aufnahme gerade nicht annehmen. Versuch es gleich noch einmal.",
  rejected: "Die Aufnahme wurde nicht angenommen. Nimm sie bitte noch einmal auf.",
};

function tooLargeMessage(kind: MediaKind): string {
  return `Die Datei ist zu groß. ${kind === "video" ? "Ein Video" : "Eine Audio-Aufnahme"} darf höchstens ${maxBytesText(kind)} haben.`;
}

const CODE_BY_SERVER: Partial<Record<MediaErrorCode, UploadErrorCode>> = {
  "too-large": "too-large",
  "unsupported-type": "unsupported-type",
  unauthorized: "unauthorized",
  forbidden: "rejected",
  "rate-limited": "rate-limited",
  incomplete: "network",
  storage: "server",
  // Auf dem Server fehlt ffmpeg: ein weiterer Versuch mit derselben Aufnahme hilft nicht.
  unavailable: "rejected",
};

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Übersetzt die Antwort des Servers in einen Fehler. Die Meldung des Servers hat Vorrang. */
function errorFromResponse(status: number, body: unknown, kind: MediaKind): UploadError {
  const data = (typeof body === "object" && body !== null ? body : {}) as { error?: unknown; code?: unknown };
  const serverMessage = typeof data.error === "string" && data.error.trim() !== "" ? data.error : null;
  let code: UploadErrorCode | undefined = typeof data.code === "string" ? CODE_BY_SERVER[data.code as MediaErrorCode] : undefined;
  if (!code) {
    if (status === 413) code = "too-large";
    else if (status === 415) code = "unsupported-type";
    else if (status === 401) code = "unauthorized";
    else if (status === 429) code = "rate-limited";
    else if (status >= 500) code = "server";
    else code = "rejected";
  }
  const fallback = code === "too-large" ? tooLargeMessage(kind) : MESSAGES[code];
  return new UploadError(code, serverMessage ?? fallback, status);
}

export type UploadProgress = { loaded: number; total: number; /** 0–1 */ ratio: number };

export type UploadOptions = {
  kind: MediaKind;
  onProgress?: (progress: UploadProgress) => void;
  /**
   * abbrechen: das Versprechen endet mit `UploadError("aborted")`. Sind schon alle Bytes gesendet, läuft
   * die Anfrage selbst weiter – nur um die Aufnahme, sobald der Server ihre Kennung nennt, dort zu löschen.
   */
  signal?: AbortSignal;
  /** bricht einen Versuch ab, wenn so lange kein Byte hinausging (Standard 30 s) */
  stallTimeoutMs?: number;
};

/** Ein Versuch. Beginnt immer bei Byte 0. */
export function uploadRecording(blob: Blob, options: UploadOptions): Promise<MediaStatusResponse> {
  const { kind, onProgress, signal, stallTimeoutMs = 30_000 } = options;

  return new Promise<MediaStatusResponse>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadError("aborted", MESSAGES.aborted));
      return;
    }
    if (blob.size === 0) {
      reject(new UploadError("rejected", "Die Aufnahme ist leer. Nimm sie bitte noch einmal auf."));
      return;
    }
    // Zu Großes gar nicht erst senden – der Server prüft es trotzdem noch einmal.
    if (blob.size > maxBytes(kind)) {
      reject(new UploadError("too-large", tooLargeMessage(kind), 413));
      return;
    }

    const xhr = new XMLHttpRequest();
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;
    let stalled = false;
    /** alle Bytes sind hinaus: was jetzt noch kommt, ist die Antwort des Servers */
    let sent = false;
    /** abgebrochen, nachdem alles gesendet war: die Antwort wird nur noch abgewartet, um zu löschen */
    let abandoned = false;

    const cleanup = () => {
      if (stallTimer) clearTimeout(stallTimer);
      signal?.removeEventListener("abort", onAbort);
    };
    const settle = (action: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      action();
    };
    const armStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        stalled = true;
        xhr.abort();
      }, stallTimeoutMs);
    };
    // Abbrechen (verwerfen, neu aufnehmen, Rekorder abgebaut). Ist die Aufnahme schon ganz hinaus, legt
    // der Server sie an – ein Abbruch ließe sie dort liegen, ohne dass der Browser ihre Kennung je
    // erfährt. Darum gilt das Hochladen für den Aufrufer sofort als abgebrochen, die Anfrage aber läuft
    // zu Ende: Mit der Antwort kommt die Kennung, und damit geht das Löschen hinaus.
    const onAbort = () => {
      if (!sent) {
        xhr.abort();
        return;
      }
      abandoned = true;
      settle(() => reject(new UploadError("aborted", MESSAGES.aborted)));
    };

    xhr.open("POST", uploadUrl(kind));
    xhr.responseType = "text";
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-Upload-Length", String(blob.size));

    xhr.upload.onprogress = (event) => {
      armStallTimer();
      const total = event.lengthComputable ? event.total : blob.size;
      onProgress?.({ loaded: event.loaded, total, ratio: total > 0 ? Math.min(1, event.loaded / total) : 0 });
    };
    // Nach dem letzten Byte rechnet nur noch der Server: dafür gilt die Frist nicht.
    xhr.upload.onload = () => {
      sent = true;
      if (stallTimer) clearTimeout(stallTimer);
      onProgress?.({ loaded: blob.size, total: blob.size, ratio: 1 });
    };

    xhr.onload = () => {
      const body = parseJson(xhr.responseText);
      if (abandoned) {
        if (xhr.status >= 200 && xhr.status < 300 && isMediaStatusResponse(body)) discardRecording(body.id);
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300 && isMediaStatusResponse(body)) {
        settle(() => resolve(body));
      } else if (xhr.status >= 200 && xhr.status < 300) {
        settle(() => reject(new UploadError("server", MESSAGES.server, xhr.status)));
      } else {
        settle(() => reject(errorFromResponse(xhr.status, body, kind)));
      }
    };
    xhr.onerror = () => settle(() => reject(new UploadError("network", MESSAGES.network)));
    xhr.onabort = () =>
      settle(() => reject(stalled ? new UploadError("stalled", MESSAGES.stalled) : new UploadError("aborted", MESSAGES.aborted)));

    signal?.addEventListener("abort", onAbort, { once: true });
    armStallTimer();
    xhr.send(blob);
  });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadError("aborted", MESSAGES.aborted));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new UploadError("aborted", MESSAGES.aborted));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export type WaitOptions = {
  signal?: AbortSignal;
  onUpdate?: (status: MediaStatusResponse) => void;
  /** längste Wartezeit insgesamt (Standard 10 Minuten) */
  timeoutMs?: number;
};

/**
 * Fragt den Stand einer eigenen Aufnahme ab, bis sie bereit ist oder gescheitert. Kurze
 * Netzaussetzer werden überbrückt. Am Anfang wird oft gefragt (Audio ist nach ein, zwei Sekunden
 * fertig), dann seltener.
 */
export async function waitUntilProcessed(mediaId: string, options: WaitOptions = {}): Promise<MediaStatusResponse> {
  const { signal, onUpdate, timeoutMs = 10 * 60_000 } = options;
  const startedAt = Date.now();
  let delay = 600;
  let failures = 0;

  for (;;) {
    await sleep(delay, signal);
    delay = Math.min(3000, Math.round(delay * 1.35));

    let response: Response;
    try {
      response = await fetch(mediaStatusUrl(mediaId), { cache: "no-store", credentials: "same-origin", signal });
    } catch (error) {
      if (signal?.aborted) throw new UploadError("aborted", MESSAGES.aborted);
      failures += 1;
      if (failures >= 8) throw new UploadError("network", MESSAGES.network);
      void error;
      continue;
    }

    // Zählt nur der Status, wird die Antwort verworfen – sonst bliebe ihre Verbindung offen.
    if (!response.ok) discardBody(response);
    if (response.status === 404) throw new UploadError("rejected", "Die Aufnahme ist nicht mehr vorhanden. Nimm sie bitte noch einmal auf.", 404);
    if (response.status === 401) throw new UploadError("unauthorized", MESSAGES.unauthorized, 401);
    if (!response.ok) {
      failures += 1;
      if (failures >= 8) throw new UploadError("server", MESSAGES.server, response.status);
      continue;
    }

    const body: unknown = await response.json().catch(() => null);
    if (!isMediaStatusResponse(body)) {
      failures += 1;
      if (failures >= 8) throw new UploadError("server", MESSAGES.server, response.status);
      continue;
    }
    failures = 0;
    onUpdate?.(body);
    if (body.status === "ready" || body.status === "failed") return body;
    if (Date.now() - startedAt > timeoutMs) {
      throw new UploadError("server", "Das Vorbereiten dauert ungewöhnlich lange. Versuch es bitte noch einmal.");
    }
  }
}

// Aufnahmen, die zu einem Beitrag gehören oder gerade geteilt werden – und solche, für die das
// Löschen schon hinausging. Beides gilt, solange die Seite im Browser geöffnet ist.
const keptRecordings = new Set<string>();
const discardedRecordings = new Set<string>();
/** Löschanfragen, auf die der Server noch nicht geantwortet hat */
const discarding = new Set<Promise<void>>();
/** Löschen, das den Server nicht erreicht hat (Funkloch): wird nachgeholt, sobald der Browser wieder online ist */
const missedDiscards = new Set<string>();
let waitingForNetwork = false;

function retryMissedDiscards(): void {
  waitingForNetwork = false;
  const again = [...missedDiscards];
  missedDiscards.clear();
  for (const mediaId of again) discardRecording(mediaId);
}

/** Das Löschen kam nicht an: beim nächsten „wieder online“ noch einmal. Scheitert es dann wieder, wartet es weiter. */
function discardLater(mediaId: string): void {
  discardedRecordings.delete(mediaId);
  missedDiscards.add(mediaId);
  if (waitingForNetwork || typeof window === "undefined") return;
  waitingForNetwork = true;
  window.addEventListener("online", retryMissedDiscards, { once: true });
}

/**
 * Diese Aufnahme wird jetzt geteilt: von hier an rührt `discardRecording` sie nicht mehr an –
 * auch nicht, wenn ihr Rekorder abgebaut wird. Lehnt der Server das Teilen ab: `releaseRecording`.
 */
export function keepRecording(mediaId: string): void {
  keptRecordings.add(mediaId);
}

/** Das Teilen ist gescheitert: die Aufnahme ist weiter ungeteilt und darf wieder verworfen werden. */
export function releaseRecording(mediaId: string): void {
  keptRecordings.delete(mediaId);
}

/**
 * Verwirft eine hochgeladene, nie geteilte Aufnahme – auch beim Verlassen der Seite (`keepalive`).
 * Eine geteilte Aufnahme (`keepRecording`) bleibt immer stehen. Erreicht das Löschen den Server nicht
 * (Funkloch), wird es nachgeholt, sobald der Browser wieder online ist – solange die Seite offen ist.
 * Was dann noch bleibt, räumt der Server nach einem Tag selbst weg.
 */
export function discardRecording(mediaId: string): void {
  if (keptRecordings.has(mediaId) || discardedRecordings.has(mediaId)) return;
  discardedRecordings.add(mediaId);
  try {
    const request: Promise<void> = fetch(mediaStatusUrl(mediaId), { method: "DELETE", credentials: "same-origin", keepalive: true })
      .then(discardBody, () => discardLater(mediaId))
      .finally(() => discarding.delete(request));
    discarding.add(request);
  } catch {
    /* fetch nicht verfügbar */
  }
}

/**
 * Erfüllt, sobald der Server jedes Löschen beantwortet hat, das gerade unterwegs ist (oder es gescheitert
 * ist). Für das, was erst danach geschehen darf: Wer sich abmeldet, bevor das Löschen angekommen ist,
 * ließe die Aufnahme liegen – ohne Sitzung nimmt der Server sie nicht mehr an.
 */
export function whenDiscarded(): Promise<void> {
  return Promise.allSettled([...discarding]).then(() => {});
}
