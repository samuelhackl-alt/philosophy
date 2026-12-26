import { site } from "@/config/site";

/**
 * Was tun, wenn ein Formular den Server gar nicht erreicht – oder der Server es nicht mehr kennt?
 * Diese Datei kennt nur die Regeln und die Sätze; das Abfangen selbst steht in `use-form-action.ts`.
 *
 *  - "connection": Die Anfrage kam nicht an oder nicht zurück (kurz ohne Netz, Verbindung
 *    abgerissen, unerwartete Antwort). Nichts wurde gespeichert; ein zweiter Versuch genügt.
 *  - "stale": Die Seite stammt aus einer älteren Version der Plattform. Nach jedem Einspielen einer
 *    neuen Version kennt der Server die Kennungen der Server Actions offener Tabs nicht mehr
 *    (Antwort 409). Hier hilft nur Neuladen.
 */
export type SubmitFailure = "connection" | "stale";

export const CONNECTION_FAILED = "Das hat gerade nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.";

/** Name des Fehlers, den Next.js wirft, wenn der Server eine Server Action nicht (mehr) kennt. */
const UNRECOGNIZED_ACTION = "UnrecognizedActionError";

export function submitFailureKind(error: unknown): SubmitFailure {
  if (error instanceof Error) {
    if (error.name === UNRECOGNIZED_ACTION) return "stale";
    // Fehlt der Kopf, an dem Next.js den Fall erkennt (ein Proxy hat ihn entfernt), bleibt der Text der Antwort.
    if (/^Server Action unavailable\b/.test(error.message)) return "stale";
  }
  return "connection";
}

/**
 * Die Meldung zum Formular. `keepsText`: Steht im Formular etwas Geschriebenes? Nur dann darf der
 * Satz versprechen, dass es bis zum Neuladen stehen bleibt.
 */
export function submitFailureMessage(kind: SubmitFailure, keepsText: boolean): string {
  if (kind === "connection") return CONNECTION_FAILED;
  return keepsText
    ? `${site.name} wurde gerade aktualisiert. Lade die Seite neu – dein Text bleibt bis dahin hier stehen.`
    : `${site.name} wurde gerade aktualisiert. Lade die Seite neu und versuch es dann noch einmal.`;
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
