import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { AiError, type AiProvider, type AiRequest, type AiResponse } from "./types";

/**
 * Anbieter „Anthropic“ über das offizielle SDK.
 *
 * - Der Schlüssel kommt aus der Umgebung (ANTHROPIC_API_KEY), das Modell aus AI_MODEL.
 * - Lehnt das Modell eine Anfrage aus Sicherheitsgründen ab, versucht es der Dienst selbst mit
 *   seinem vorgesehenen Ersatzmodell (`fallbacks: "default"`); `model` in der Antwort nennt das
 *   Modell, das tatsächlich geantwortet hat.
 * - Prompts und Antworten werden nie protokolliert, auch nicht im Fehlerfall.
 */

/** Voreinstellung, wenn AI_MODEL nicht gesetzt ist. */
export const DEFAULT_AI_MODEL = "claude-opus-5-5";

/** Eine Anfrage darf so lange dauern; das SDK wiederholt bei vorübergehenden Fehlern selbst. */
export const AI_TIMEOUT_MS = 60_000;
export const AI_MAX_RETRIES = 2;

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

type MessagesClient = { beta: { messages: Pick<Anthropic["beta"]["messages"], "create"> } };

export type AnthropicProviderOptions = {
  apiKey: string;
  model?: string;
  /** nur für Tests: ein vorbereiteter Client statt des echten */
  client?: MessagesClient;
};

export function createAnthropicProvider(options: AnthropicProviderOptions): AiProvider {
  const model = options.model?.trim() || DEFAULT_AI_MODEL;
  let client: MessagesClient | undefined = options.client;

  return {
    name: "anthropic",
    async generate(request: AiRequest): Promise<AiResponse> {
      if (!client) {
        if (!options.apiKey) throw new AiError("not_configured");
        client = new Anthropic({ apiKey: options.apiKey, timeout: AI_TIMEOUT_MS, maxRetries: AI_MAX_RETRIES });
      }

      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await client.beta.messages.create({
          model,
          max_tokens: request.maxTokens,
          system: request.system,
          messages: [{ role: "user", content: request.user }],
          output_config: {
            effort: "medium",
            ...(request.schema ? { format: { type: "json_schema" as const, schema: request.schema } } : {}),
          },
          betas: [FALLBACK_BETA],
          fallbacks: "default",
        });
      } catch (error) {
        throw mapSdkError(error);
      }

      // Erst den Grund des Endes prüfen, dann den Inhalt lesen.
      if (response.stop_reason === "refusal") throw new AiError("refusal");
      if (response.stop_reason === "max_tokens") throw new AiError("truncated");

      const text = response.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("")
        .trim();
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
    },
  };
}

/** Übersetzt die Fehler des SDK – vom genauesten zum allgemeinsten – in unsere Fehlerarten. */
function mapSdkError(error: unknown): AiError {
  if (error instanceof AiError) return error;
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new AiError("timeout");
  if (error instanceof Anthropic.APIConnectionError) return new AiError("connection");
  if (error instanceof Anthropic.AuthenticationError) return new AiError("auth");
  if (error instanceof Anthropic.PermissionDeniedError) return new AiError("auth");
  if (error instanceof Anthropic.NotFoundError) return new AiError("auth");
  if (error instanceof Anthropic.RateLimitError) return new AiError("rate_limit");
  if (error instanceof Anthropic.BadRequestError) return new AiError("bad_request");
  if (error instanceof Anthropic.APIError) {
    const status = typeof error.status === "number" ? error.status : 0;
    if (status === 408) return new AiError("timeout");
    if (status >= 500) return new AiError("overloaded");
    return new AiError("unknown");
  }
  return new AiError("unknown");
}
