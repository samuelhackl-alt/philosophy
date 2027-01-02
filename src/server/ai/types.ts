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
 * Probelauf), nie für Mitglieder. Enthält weder Schlüssel noch Prompt noch Antwort: `AiError`
 * nimmt jede Angabe nur in der Form an, die `cleanDetail()` durchlässt.
 */
export type AiErrorDetail = {
  /** HTTP-Status der Antwort, falls es eine gab */
  status?: number;
  /** Kennung der Anfrage beim Anbieter – hilft dessen Support beim Nachsehen */
  requestId?: string;
  /** die Fehlerart, wie der Anbieter sie nennt (etwa „overloaded_error“) */
  errorType?: string;
  /**
   * die Meldung des Anbieters (englisch) – nur bei Fehlern der Einrichtung (`isSetupProblem`),
   * und nur bereinigt und gekürzt (`cleanProviderMessage`)
   */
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

/* ─────────────────────── Was vom Anbieter in Protokoll und /admin darf ─────────────────────── */

/** Mehr liest niemand; begrenzt zugleich die Arbeit an einer Meldung beliebiger Länge. */
const PROVIDER_MESSAGE_INPUT = 4000;
export const PROVIDER_MESSAGE_LENGTH = 300;

/** Anführungszeichen jeder Art: gerade, typografische, Winkel, Akzente, ostasiatische. */
const QUOTE = /["'`´‘’‚‛“”„‟«»‹›「」『』〝〞＂＇]/u;
const LETTER = /[\p{L}\p{N}]/u;
/** Was im Englischen auf einen Apostroph mitten im Wort folgt: don't, it's, you've, we'll … */
const CONTRACTION = /^(?:s|t|d|m|re|ve|ll)(?![\p{L}\p{N}])/iu;

/**
 * Macht aus der Meldung des Anbieters etwas, das im Protokoll und unter /admin stehen darf. Der
 * Anbieter schreibt sie frei; sie kann zitieren, was wir geschickt haben (Text von Mitgliedern),
 * oder etwas nennen, das wie ein Schlüssel aussieht. Deshalb:
 *
 * 1. Alles zwischen dem ersten und dem letzten Anführungszeichen wird zu „…“ – bei ungerader
 *    Zahl (ein Zitat ohne Ende) alles ab dem ersten. So bleibt auch nichts stehen, wenn das
 *    Zitierte selbst Anführungszeichen enthält. Nur der Apostroph einer englischen Kurzform
 *    („doesn't“, „you've“) zählt nicht als Anführungszeichen.
 * 2. Was wie ein Schlüssel oder Token beginnt (sk-…, Bearer …, eyJ…), wird zu „…“.
 * 3. Jede Kette von 20 oder mehr Zeichen ohne Leerzeichen wird zu „…“.
 * 4. Eine Zeile, höchstens 300 Zeichen.
 */
export function cleanProviderMessage(raw: string): string {
  // Steuerzeichen und Umbrüche zuerst: Die Meldung steht in EINER Zeile des Protokolls.
  let text = raw.slice(0, PROVIDER_MESSAGE_INPUT).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ");

  const marks: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (!QUOTE.test(char)) continue;
    const apostrophe = (char === "'" || char === "’") && index > 0 && LETTER.test(text.charAt(index - 1)) && CONTRACTION.test(text.slice(index + 1, index + 4));
    if (!apostrophe) marks.push(index);
  }
  const first = marks[0];
  const last = marks.at(-1);
  if (first !== undefined && last !== undefined) {
    const end = marks.length % 2 === 0 ? last + 1 : text.length;
    text = `${text.slice(0, first)} … ${text.slice(end)}`;
  }

  text = text
    .replace(/\bBearer\s+\S+/gi, "…")
    .replace(/\b(?:sk|pk|rk)[-_][\w.-]*/gi, "…")
    .replace(/\beyJ[\w.-]*/g, "…")
    .replace(/\S{20,}/g, "…")
    .replace(/\s+/g, " ")
    .replace(/…(?: ?…)+/g, "…")
    .trim();
  return text.slice(0, PROVIDER_MESSAGE_LENGTH).trimEnd();
}

/**
 * Lässt von den Angaben des Anbieters nur durch, was geprüft ist: Status als Zahl, Kennung und
 * Fehlerart in ihrer festen Form, die Meldung nur bei Fehlern der Einrichtung und nur bereinigt.
 */
function cleanDetail(kind: AiErrorKind, detail: AiErrorDetail): AiErrorDetail {
  const status = typeof detail.status === "number" && Number.isInteger(detail.status) && detail.status >= 100 && detail.status <= 599 ? detail.status : null;
  const requestId = typeof detail.requestId === "string" && /^[\w-]{1,80}$/.test(detail.requestId) ? detail.requestId : null;
  const errorType = typeof detail.errorType === "string" && /^[a-z][a-z0-9_]{0,59}$/.test(detail.errorType) ? detail.errorType : null;
  const apiMessage = isSetupProblem(kind) && typeof detail.apiMessage === "string" ? cleanProviderMessage(detail.apiMessage) : "";
  return {
    ...(status !== null ? { status } : {}),
    ...(requestId !== null ? { requestId } : {}),
    ...(errorType !== null ? { errorType } : {}),
    ...(apiMessage !== "" && apiMessage !== "…" ? { apiMessage } : {}),
  };
}

/* ─────────────────────────────── Die Fehlerklasse ─────────────────────────────── */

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
    this.detail = cleanDetail(kind, detail);
  }

  /**
   * Der Fehler für den Betreiber: unser Hinweis in ganzen Sätzen, dahinter in Klammern Status,
   * Fehlerart und Kennung der Anfrage – und nur bei Fehlern der Einrichtung die bereinigte Meldung
   * des Anbieters. Nie in eine Antwort an Mitglieder schreiben.
   */
  get operatorMessage(): string {
    const facts = [
      ...(this.detail.status ? [`HTTP ${this.detail.status}`] : []),
      ...(this.detail.errorType ? [`Fehlerart ${this.detail.errorType}`] : []),
      ...(this.detail.apiMessage ? [`Meldung des Anbieters: ${this.detail.apiMessage}`] : []),
      ...(this.detail.requestId ? [`Anfrage ${this.detail.requestId}`] : []),
    ];
    return facts.length > 0 ? `${OPERATOR_HINTS[this.kind]} (${facts.join(" · ")})` : OPERATOR_HINTS[this.kind];
  }
}

/**
 * Ist das ein `AiError`? Erkannt wird er an Merkmalen, nie an der Klasse: Im fertigen Paket gibt
 * es dieses Modul mehrfach (der Start des Servers in `src/instrumentation.ts` lädt eine eigene
 * Kopie), und der Anbieter, den die Startprüfung anlegt, wirft Fehler aus SEINER Kopie der Klasse.
 * Der Vergleich über die Klasse wäre dort falsch – jeder KI-Fehler würde zu „unknown“. Deshalb
 * fragt im ganzen Projekt nur diese Funktion (Regel in `tests/unit/ai-prompt.test.ts`).
 */
export function isAiError(error: unknown): error is AiError {
  if (!(error instanceof Error) || error.name !== "AiError") return false;
  const kind: unknown = (error as { kind?: unknown }).kind;
  return typeof kind === "string" && Object.hasOwn(USER_MESSAGES, kind);
}

export function toAiError(error: unknown): AiError {
  return isAiError(error) ? error : new AiError("unknown");
}
