import { site } from "@/config/site";

/**
 * Was tun, wenn ein Formular den Server gar nicht erreicht – oder der Server es nicht mehr kennt?
 * Diese Datei kennt nur die Regeln und die Sätze; das Abfangen selbst steht in `use-form-action.ts`.
 *
 *  - "connection": Die Anfrage kam nicht an oder nicht zurück (kurz ohne Netz, Verbindung
 *    abgerissen). Nichts wurde gespeichert; ein zweiter Versuch genügt.
 *  - "stale": Die Seite stammt aus einer älteren Version der Plattform. Nach jedem Einspielen einer
 *    neuen Version kennt der Server die Kennungen der Server Actions offener Tabs nicht mehr
 *    (Antwort 409). Hier hilft nur Neuladen.
 *  - "server": Der Server hat geantwortet, aber mit einem Fehler – eine Ausnahme in der Action (500),
 *    die Fehlerseite eines Proxys davor (502, 503), eine zu große Eingabe. An der Verbindung des Menschen
 *    liegt es dann nicht, und der Satz sagt das auch nicht.
 */
export type SubmitFailure = "connection" | "stale" | "server";

export const CONNECTION_FAILED = "Das hat gerade nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.";

/** Name des Fehlers, den Next.js wirft, wenn der Server eine Server Action nicht (mehr) kennt. */
const UNRECOGNIZED_ACTION = "UnrecognizedActionError";

/** So heißen Abrufe, die der Browser selbst beendet hat (abgebrochen, Zeit abgelaufen, kein Netz). */
const BROWSER_ENDED = new Set(["AbortError", "TimeoutError", "NetworkError"]);

/**
 * Woran man die Fälle im Browser unterscheidet (in Chromium gemessen, Safari und Firefox benennen den ersten
 * nur anders): Ein Abruf, der das Netz nicht erreicht oder abreißt, endet als `TypeError` („Failed to fetch“,
 * „Load failed“). Eine Ausnahme in der Action kommt als `Error` mit dem Feld `digest` an, die Fehlerseite
 * eines Proxys als `Error` mit dem Text der Antwort oder „An unexpected response was received from the server.“
 */
export function submitFailureKind(error: unknown): SubmitFailure {
  if (!(error instanceof Error)) return "connection";
  if (error.name === UNRECOGNIZED_ACTION) return "stale";
  // Fehlt der Kopf, an dem Next.js den Fall erkennt (ein Proxy hat ihn entfernt), bleibt der Text der Antwort.
  if (/^Server Action unavailable\b/.test(error.message)) return "stale";
  const digest = (error as { digest?: unknown }).digest;
  // Weiterleitung und „nicht gefunden“ meldet Next.js auf demselben Weg (`NEXT_REDIRECT;…`): kein Fehler des Servers.
  if (typeof digest === "string") return digest.startsWith("NEXT_") ? "connection" : "server";
  if (error instanceof TypeError || BROWSER_ENDED.has(error.name)) return "connection";
  return "server";
}

/**
 * Die Meldung zum Formular. `keepsText`: Steht im Formular etwas Geschriebenes? Nur dann darf der
 * Satz versprechen, dass es stehen bleibt.
 */
export function submitFailureMessage(kind: SubmitFailure, keepsText: boolean): string {
  if (kind === "connection") return CONNECTION_FAILED;
  if (kind === "server") {
    return keepsText ? "Das hat bei uns gerade nicht geklappt. Dein Text bleibt hier stehen – versuch es gleich noch einmal." : "Das hat bei uns gerade nicht geklappt. Versuch es gleich noch einmal.";
  }
  return keepsText
    ? `${site.name} wurde gerade aktualisiert. Lade die Seite neu – dein Text bleibt bis dahin hier stehen.`
    : `${site.name} wurde gerade aktualisiert. Lade die Seite neu und versuch es dann noch einmal.`;
}

/**
 * Die Meldung für Bedienelemente ohne Formular, die eine Server Action selbst rufen (Umschalter, Löschen,
 * „Mehr laden“, Knöpfe der Moderation): im `catch` statt eines festen Satzes über die Verbindung. Auf einer
 * veralteten Seite hilft kein zweiter Versuch – dort steht derselbe Satz wie in den Formularen. `connection`
 * ist der Satz der Stelle für das Funkloch, wo sie einen eigenen hat („Mehr ließ sich gerade nicht laden …“).
 */
export function actionFailureMessage(error: unknown, connection: string = CONNECTION_FAILED): string {
  const kind = submitFailureKind(error);
  return kind === "connection" ? connection : submitFailureMessage(kind, false);
}

/**
 * Der Zustand eines Formulars nach einem gescheiterten Absenden: nur die Meldung und – wo es sie
 * gibt – `values` (daraus füllen sich Felder; fielen sie weg, leerte sich ein Feld, das seit der
 * letzten Antwort niemand angefasst hat). Feldfehler und alles andere vom letzten Mal gehen:
 * seither kann das Mitglied sie längst behoben haben.
 */
export function withSubmitFailure<State extends { ok: boolean; message?: string }>(state: State, error: unknown, keepsText: boolean): State {
  const failed: { ok: boolean; message: string; values?: unknown } = { ok: false, message: submitFailureMessage(submitFailureKind(error), keepsText) };
  if ("values" in state && state.values !== undefined) failed.values = state.values;
  return failed as State;
}

/* ─────────────────────────────── Fehlerseiten ─────────────────────────────── */

/**
 * Warum eine Seite auf der Fehlerseite gelandet ist – soweit der Browser es wissen kann:
 * "offline" (das Gerät hat kein Netz), "connection" (ein Abruf ist gescheitert, obwohl das Gerät
 * sich im Netz wähnt) oder "unknown" (ein Fehler der Plattform).
 */
export type PageErrorCause = "offline" | "connection" | "unknown";

/** So nennen Chromium, Safari und Firefox einen Abruf, der das Netz nicht erreicht hat. */
const FETCH_FAILED = /failed to fetch|load failed|networkerror|network request failed|network connection was lost/i;

export function pageErrorCause(error: unknown, online: boolean): PageErrorCause {
  if (!online) return "offline";
  if (error instanceof TypeError && FETCH_FAILED.test(error.message)) return "connection";
  return "unknown";
}

/**
 * Überschrift und Satz der Fehlerseite, wenn es an der Verbindung liegt – `null`, wenn nicht: dann
 * zeigt die Seite ihren eigenen Text („Es liegt an uns“ stimmt nur in diesem Fall).
 */
export function connectionErrorText(cause: PageErrorCause): { title: string; text: string } | null {
  if (cause === "offline") {
    return { title: "Du bist gerade offline.", text: "Ohne Verbindung lässt sich das nicht laden. Sobald du wieder im Netz bist, versuch es noch einmal." };
  }
  if (cause === "connection") {
    return { title: "Die Verbindung ist abgerissen.", text: `${site.name} hat nicht geantwortet. Prüf deine Verbindung und versuch es noch einmal.` };
  }
  return null;
}
