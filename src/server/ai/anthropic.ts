import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { noteAiFailure, noteAiFallbackOff, noteAiSuccess } from "./health";
import { AiError, type AiErrorDetail, type AiProvider, type AiRequest, type AiResponse, isAiError } from "./types";

/**
 * Anbieter „Anthropic“ über das offizielle SDK.
 *
 * - Der Schlüssel kommt aus der Umgebung (ANTHROPIC_API_KEY), das Modell aus AI_MODEL.
 * - Die Anfrage enthält nur, was jedes aktuelle Modell ab Claude 4.6 annimmt: keine Vorgabe zum
 *   Nachdenken (`thinking`; die Modelle entscheiden selbst, abschalten lässt es sich bei den neuen
 *   nicht), keine `temperature`, keine vorgegebene Antwort. Die Tiefe steuert `output_config.effort`.
 * - Lehnt das Modell eine Anfrage aus Sicherheitsgründen ab, versucht es der Dienst selbst mit
 *   seinem vorgesehenen Ersatzmodell (`fallbacks: "default"`, eine Beta); `model` in der Antwort
 *   nennt das Modell, das tatsächlich geantwortet hat. Nimmt der Dienst diese Beta für das Konto
 *   nicht an, geht dieselbe Anfrage ohne sie hinaus – eine Ablehnung bleibt dann eine Ablehnung.
 * - Prompts und Antworten werden nie protokolliert, auch nicht im Fehlerfall.
 */

/**
 * Voreinstellung, wenn AI_MODEL nicht gesetzt ist. Claude Opus 5.5 braucht – anders als das neuere
 * Opus 5.6 und die Fable-Modelle – keine eingeschaltete Datenaufbewahrung beim Anbieter und kostet
 * dasselbe wie Opus 5.6. Günstiger: claude-sonnet-5-6 (halber Preis) oder claude-haiku-5-5.
 */
export const DEFAULT_AI_MODEL = "claude-opus-5-5";

/** Eine Anfrage darf so lange dauern; das SDK wiederholt bei vorübergehenden Fehlern selbst. */
export const AI_TIMEOUT_MS = 60_000;
export const AI_MAX_RETRIES = 2;

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

type MessagesClient = {
  beta: { messages: Pick<Anthropic["beta"]["messages"], "create"> };
  /** für die Prüfung von Schlüssel und Modell; in Tests darf sie fehlen */
  models?: Pick<Anthropic["models"], "retrieve">;
};

export type AnthropicProviderOptions = {
  apiKey: string;
  model?: string;
  /** nur für Tests: ein vorbereiteter Client statt des echten */
  client?: MessagesClient;
};

export function createAnthropicProvider(options: AnthropicProviderOptions): AiProvider {
  const model = options.model?.trim() || DEFAULT_AI_MODEL;
  let client: MessagesClient | undefined = options.client;
  // Ob die Anfrage den Ersatzweg bei Ablehnungen mitschickt. Wird erst abgeschaltet, wenn feststeht,
  // dass der Dienst genau daran Anstoß nimmt: mit ihr abgewiesen, ohne sie angenommen.
  let withFallbacks = true;

  function connect(): MessagesClient {
    if (!client) {
      if (!options.apiKey) throw new AiError("not_configured");
      client = new Anthropic({ apiKey: options.apiKey, timeout: AI_TIMEOUT_MS, maxRetries: AI_MAX_RETRIES });
    }
    return client;
  }

  function send(api: MessagesClient, request: AiRequest, fallbacks: boolean): Promise<Anthropic.Beta.BetaMessage> {
    return api.beta.messages.create({
      model,
      max_tokens: request.maxTokens,
      system: request.system,
      messages: [{ role: "user", content: request.user }],
      output_config: {
        effort: "medium",
        ...(request.schema ? { format: { type: "json_schema" as const, schema: request.schema } } : {}),
      },
      ...(fallbacks ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
    });
  }

  async function call(request: AiRequest): Promise<AiResponse> {
    const api = connect();

    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await send(api, request, withFallbacks);
    } catch (error) {
      if (!(withFallbacks && error instanceof Anthropic.BadRequestError)) throw mapSdkError(error);
      // „Ungültige Anfrage“ kann an der Beta für das Ersatzmodell liegen (nicht für jedes Konto
      // freigeschaltet). Ein abgewiesener Versuch kostet nichts; derselbe Aufruf geht einmal ohne sie.
      try {
        response = await send(api, request, false);
      } catch {
        throw mapSdkError(error);
      }
      withFallbacks = false;
      noteAiFallbackOff(model);
    }

    // Erst den Grund des Endes prüfen, dann den Inhalt lesen. Der Grund wird als Text verglichen:
    // Der Dienst kennt Gründe, die diese Fassung des SDK noch nicht aufzählt.
    const stopReason: string | null = response.stop_reason;
    if (stopReason === "refusal") throw new AiError("refusal");
    if (stopReason === "max_tokens" || stopReason === "model_context_window_exceeded") throw new AiError("truncated");
    // Die Antwort hat das verlangte Schema nie erfüllt: verwerfen, nicht lesen.
    if (stopReason === "schema_enforcement_failed") throw new AiError("invalid_output");

    const texts = response.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
    // Mit Schema steht das JSON im letzten Textblock; ohne Schema gehören alle Textblöcke zur Antwort.
    const text = (request.schema ? (texts.at(-1) ?? "") : texts.join("")).trim();
    if (text === "") throw new AiError("invalid_output");

    let object: unknown = null;
    if (request.schema) {
      try {
        object = JSON.parse(text);
      } catch {
        throw new AiError("invalid_output");
      }
    }

    const usage = response.usage;
    return {
      text,
      object,
      model: response.model,
      inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
      outputTokens: usage.output_tokens,
    };
  }

  return {
    name: "anthropic",
    model,
    async generate(request: AiRequest): Promise<AiResponse> {
      try {
        const response = await call(request);
        noteAiSuccess();
        return response;
      } catch (error) {
        const aiError = mapSdkError(error);
        // Eine Ablehnung oder eine unbrauchbare Antwort ist ein Ergebnis des Modells, kein Ausfall.
        if (aiError.kind !== "not_configured") noteAiFailure(aiError, model, request.purpose);
        throw aiError;
      }
    },
    async check(): Promise<AiError | null> {
      try {
        const api = connect();
        // Die Abfrage eines Modells kostet nichts und scheitert genau dann, wenn der Schlüssel nicht
        // gilt (401) oder das Konto das Modell nicht nutzen kann (404).
        if (api.models) await api.models.retrieve(model);
        return null;
      } catch (error) {
        const aiError = mapSdkError(error);
        if (aiError.kind !== "not_configured") noteAiFailure(aiError, model, "Prüfung von Schlüssel und Modell");
        return aiError;
      }
    },
  };
}

/**
 * Was der Anbieter gemeldet hat. Die Meldung geht hier roh weiter: `AiError` nimmt sie nur bei
 * Fehlern der Einrichtung an und bereinigt sie selbst (`cleanProviderMessage`) – so kommt keine
 * Meldung an dieser Prüfung vorbei ins Protokoll.
 */
function detailOf(error: InstanceType<typeof Anthropic.APIError>): AiErrorDetail {
  return {
    ...(typeof error.status === "number" ? { status: error.status } : {}),
    ...(error.requestID ? { requestId: error.requestID } : {}),
    ...(error.type ? { errorType: error.type } : {}),
    ...(error.apiMessage ? { apiMessage: error.apiMessage } : {}),
  };
}

/**
 * Übersetzt die Fehler des SDK – vom genauesten zum allgemeinsten – in unsere Fehlerarten.
 * Unterschieden wird nach Klasse, Status und Fehlercode, nie nach dem Wortlaut einer Meldung.
 */
export function mapSdkError(error: unknown): AiError {
  if (isAiError(error)) return error;
  // Ohne Antwort des Dienstes: Zeitüberschreitung vor Verbindungsfehler (die eine Klasse erbt von der anderen).
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new AiError("timeout");
  if (error instanceof Anthropic.APIConnectionError) return new AiError("connection");
  if (!(error instanceof Anthropic.APIError)) return new AiError("unknown");

  const detail = detailOf(error);
  const fail = (kind: AiError["kind"]) => new AiError(kind, undefined, detail);

  // Einrichtung: Schlüssel, Rechte, Modell, Guthaben.
  if (error instanceof Anthropic.AuthenticationError) return fail("auth");
  if (error instanceof Anthropic.PaymentRequiredError) return fail("billing");
  if (error instanceof Anthropic.PermissionDeniedError) return fail("forbidden");
  if (error instanceof Anthropic.NotFoundError) return fail("model");
  // 429 ist meist „zu viele Aufrufe pro Minute“ – mit diesem Code aber die Ausgabengrenze des Kontos:
  // Dann hilft kein Warten, sondern nur der Betreiber.
  if (error instanceof Anthropic.RateLimitError) return fail(error.errorCode === "enforced_spend_limit_reached" ? "billing" : "rate_limit");
  if (error instanceof Anthropic.BadRequestError || error instanceof Anthropic.ContentTooLargeError || error instanceof Anthropic.UnprocessableEntityError) {
    return fail("bad_request");
  }
  // Vorübergehend, beim Anbieter: Zeitüberschreitung (408, 504) vor Überlast (529) vor allen übrigen 5xx.
  if (error instanceof Anthropic.RequestTimeoutError || error instanceof Anthropic.GatewayTimeoutError) return fail("timeout");
  if (error instanceof Anthropic.OverloadedError || error instanceof Anthropic.InternalServerError) return fail("overloaded");

  // Fehler ohne eigene Klasse (etwa in einem Strom): nach der Art, die der Dienst nennt.
  switch (error.type) {
    case "authentication_error":
      return fail("auth");
    case "billing_error":
      return fail("billing");
    case "permission_error":
      return fail("forbidden");
    case "not_found_error":
      return fail("model");
    case "rate_limit_error":
      return fail("rate_limit");
    case "invalid_request_error":
      return fail("bad_request");
    case "timeout_error":
      return fail("timeout");
    case "overloaded_error":
    case "api_error":
      return fail("overloaded");
    default:
      return fail("unknown");
  }
}
