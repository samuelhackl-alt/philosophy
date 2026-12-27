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
  /** das eingestellte Modell – für das Protokoll und den Probelauf */
  readonly model?: string;
  generate(request: AiRequest): Promise<AiResponse>;
  /**
   * Prüft ohne Kosten, ob Schlüssel und Modell beim Anbieter gelten (eine Abfrage der Modellliste,
   * kein Aufruf des Modells). `null` heißt: nichts auszusetzen.
   */
  check?(): Promise<AiError | null>;
}

/* ─────────────────────────────── Fehler ─────────────────────────────── */

export type AiErrorKind =
  | "not_configured"
  | "auth"
  | "forbidden"
  | "model"
  | "billing"
  | "rate_limit"
  | "overloaded"
  | "timeout"
  | "connection"
  | "bad_request"
  | "refusal"
  | "truncated"
  | "invalid_output"
  | "unknown";

/** Liegt es an der Einrichtung, erfährt das Mitglied nur das – was genau fehlt, steht unter /admin. */
const SETUP_MESSAGE =
  "Die KI ist gerade nicht erreichbar. Das liegt an der Einrichtung der Plattform, nicht an dir – die Moderation sieht einen Hinweis dazu.";

/** Ruhige Meldungen für die Oberfläche. Sie verraten nichts über Schlüssel, Modell oder Inhalt. */
const USER_MESSAGES: Record<AiErrorKind, string> = {
  not_configured: "Die KI ist auf dieser Plattform gerade nicht eingerichtet.",
  auth: SETUP_MESSAGE,
  forbidden: SETUP_MESSAGE,
  model: SETUP_MESSAGE,
  billing: SETUP_MESSAGE,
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

/**
 * Was der Anbieter zu einem Fehler mitgeteilt hat – nur für den Betreiber (Protokoll, /admin,
 * Probelauf), nie für Mitglieder. Enthält weder Schlüssel noch Prompt noch Antwort.
 */
export type AiErrorDetail = {
  /** HTTP-Status der Antwort, falls es eine gab */
  status?: number;
  /** Kennung der Anfrage beim Anbieter – hilft dessen Support beim Nachsehen */
  requestId?: string;
  /** die Meldung des Anbieters im Wortlaut (englisch), gekürzt */
  apiMessage?: string;
};

/**
 * Fehlerarten, die an der Einrichtung liegen: Sie treffen jeden Aufruf, bis der Betreiber etwas
 * ändert. Sie stehen deshalb auch oben unter /admin (`aiSetupWarnings()`).
 */
const SETUP_KINDS: ReadonlySet<AiErrorKind> = new Set(["auth", "forbidden", "model", "billing", "bad_request"]);

export function isSetupProblem(kind: AiErrorKind): boolean {
  return SETUP_KINDS.has(kind);
}

/** Dieselben Fehler in ganzen Sätzen für den Betreiber: was los ist und was zu tun ist. */
const OPERATOR_HINTS: Record<AiErrorKind, string> = {
  not_configured: "Es ist kein Schlüssel eingetragen (ANTHROPIC_API_KEY ist leer).",
  auth: "Der KI-Anbieter lehnt den Schlüssel ab. In ANTHROPIC_API_KEY steht ein falscher, unvollständig kopierter oder gelöschter Schlüssel. Trag einen gültigen Schlüssel aus der Anthropic Console ein (ohne Leerzeichen und Anführungszeichen) und starte den Server neu.",
  forbidden:
    "Der KI-Anbieter erlaubt diesem Schlüssel den Aufruf nicht. Prüf in der Anthropic Console, ob die Organisation und der Arbeitsbereich des Schlüssels das Modell nutzen dürfen.",
  model:
    "Der KI-Anbieter kennt das eingestellte Modell nicht oder gibt es für dieses Konto nicht frei. Lass AI_MODEL leer (dann gilt die Voreinstellung) oder trag eine gültige Kennung ein, zum Beispiel claude-sonnet-5-6, und starte den Server neu.",
  billing:
    "Der KI-Anbieter nimmt keine Aufrufe an, weil dem Konto das Guthaben fehlt oder seine Ausgabengrenze für diesen Monat erreicht ist. Lade in der Anthropic Console unter „Billing“ Guthaben auf oder heb die Grenze an.",
  rate_limit:
    "Der KI-Anbieter begrenzt gerade die Aufrufe dieses Kontos. Das legt sich meist nach kurzer Zeit. Häuft es sich, prüf in der Anthropic Console die Grenzen des Kontos (Limits).",
  overloaded: "Der KI-Anbieter ist gerade überlastet oder gestört. Das liegt nicht an der Plattform und legt sich meist von selbst.",
  timeout: "Der KI-Anbieter hat nicht rechtzeitig geantwortet. Das liegt meist an hoher Last beim Anbieter oder an einer langsamen Verbindung des Servers.",
  connection: "Der Server erreicht den KI-Anbieter nicht (api.anthropic.com). Prüf die Internetverbindung und die Firewall des Servers.",
  bad_request:
    "Der KI-Anbieter weist die Anfrage als ungültig zurück. Meist passt das Modell in AI_MODEL nicht zu dieser Plattform (nötig ist ein aktuelles Modell ab Claude 4.6, nicht claude-haiku-4-5), oder das Konto erfüllt eine Voraussetzung des Modells nicht. Lass AI_MODEL leer und starte den Server neu.",
  refusal: "Das Modell hat diese Anfrage aus Sicherheitsgründen abgelehnt. Das ist kein Fehler der Einrichtung.",
  truncated: "Die Antwort des Modells war länger als erlaubt und wurde abgeschnitten.",
  invalid_output: "Die Antwort des Modells war leer oder hatte nicht die verlangte Form.",
  unknown: "Beim Aufruf des KI-Anbieters ist ein unerwarteter Fehler aufgetreten.",
};

/** Fehler eines KI-Aufrufs: `kind` für die Auswertung, `userMessage` für die Oberfläche. */
export class AiError extends Error {
  readonly kind: AiErrorKind;
  readonly userMessage: string;
  readonly detail: AiErrorDetail;

  constructor(kind: AiErrorKind, userMessage?: string, detail: AiErrorDetail = {}) {
    super(`KI-Aufruf fehlgeschlagen (${kind})`);
    this.name = "AiError";
    this.kind = kind;
    this.userMessage = userMessage ?? USER_MESSAGES[kind];
    this.detail = detail;
  }

  /**
   * Der Fehler für den Betreiber: Hinweis in ganzen Sätzen, dahinter in Klammern, was der Anbieter
   * gemeldet hat. Nie in eine Antwort an Mitglieder schreiben.
   */
  get operatorMessage(): string {
    const facts = [
      ...(this.detail.status ? [`HTTP ${this.detail.status}`] : []),
      ...(this.detail.apiMessage ? [`Meldung des Anbieters: ${this.detail.apiMessage}`] : []),
      ...(this.detail.requestId ? [`Anfrage ${this.detail.requestId}`] : []),
    ];
    return facts.length > 0 ? `${OPERATOR_HINTS[this.kind]} (${facts.join(" · ")})` : OPERATOR_HINTS[this.kind];
  }
}

export function toAiError(error: unknown): AiError {
  return error instanceof AiError ? error : new AiError("unknown");
}
