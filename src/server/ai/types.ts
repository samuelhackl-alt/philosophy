import "server-only";

/**
 * Die eine Schnittstelle zu einem Sprachmodell. Alles, was die Plattform von einer KI braucht,
 * geht durch `generate` – so lässt sich der Anbieter austauschen und in Tests ersetzen.
 */

/** Wofür der Aufruf ist. Steht nie im Prompt; dient dem Protokoll und dem Beispiel-Anbieter. */
export type AiPurpose = "agent:rueckfrage" | "agent:gegenrede" | "agent:zusammenfassung" | "moderation";

export type AiRequest = {
  purpose: AiPurpose;
  /** feste Anweisungen der Plattform – enthält nie Text von Mitgliedern */
  system: string;
  /** Aufgabe und Daten (Texte von Mitgliedern stehen nur hier, in gekennzeichneten Blöcken) */
  user: string;
  maxTokens: number;
  /** JSON-Schema: Die Antwort ist dann ein Objekt in dieser Form (`object`). */
  schema?: Record<string, unknown>;
};

export type AiResponse = {
  text: string;
  /** nur mit `schema`: die gelesene JSON-Antwort – ungeprüft, die aufrufende Stelle prüft mit zod */
  object: unknown;
  model: string;
  inputTokens: number;
  outputTokens: number;
};

export interface AiProvider {
  readonly name: string;
  generate(request: AiRequest): Promise<AiResponse>;
}

/* ─────────────────────────────── Fehler ─────────────────────────────── */

export type AiErrorKind =
  | "not_configured"
  | "auth"
  | "rate_limit"
  | "overloaded"
  | "timeout"
  | "connection"
  | "bad_request"
  | "refusal"
  | "truncated"
  | "invalid_output"
  | "unknown";

/** Ruhige Meldungen für die Oberfläche. Sie verraten nichts über Schlüssel, Modell oder Inhalt. */
const USER_MESSAGES: Record<AiErrorKind, string> = {
  not_configured: "Die KI ist auf dieser Plattform gerade nicht eingerichtet.",
  auth: "Die KI ist gerade nicht erreichbar. Das liegt an der Einrichtung der Plattform, nicht an dir – die Moderation weiß Bescheid, sobald du es ihr meldest.",
  rate_limit: "Die KI ist gerade stark gefragt. Versuch es in ein paar Minuten noch einmal.",
  overloaded: "Die KI ist gerade überlastet. Versuch es in ein paar Minuten noch einmal.",
  timeout: "Die KI hat zu lange für ihre Antwort gebraucht. Versuch es noch einmal.",
  connection: "Die Verbindung zur KI ist gerade gestört. Versuch es in ein paar Minuten noch einmal.",
  bad_request: "Die KI konnte diese Anfrage nicht verarbeiten. Versuch es später noch einmal.",
  refusal: "Die KI hat zu diesem Inhalt nichts geschrieben.",
  truncated: "Die Antwort der KI war unvollständig. Versuch es noch einmal.",
  invalid_output: "Die Antwort der KI war nicht brauchbar. Versuch es noch einmal.",
  unknown: "Bei der KI ist etwas schiefgegangen. Versuch es später noch einmal.",
};

/** Fehler eines KI-Aufrufs: `kind` für die Auswertung, `userMessage` für die Oberfläche. */
export class AiError extends Error {
  readonly kind: AiErrorKind;
  readonly userMessage: string;

  constructor(kind: AiErrorKind, userMessage?: string) {
    super(`KI-Aufruf fehlgeschlagen (${kind})`);
    this.name = "AiError";
    this.kind = kind;
    this.userMessage = userMessage ?? USER_MESSAGES[kind];
  }
}

export function toAiError(error: unknown): AiError {
  return error instanceof AiError ? error : new AiError("unknown");
}
