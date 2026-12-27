import "server-only";

import { env } from "@/lib/env";

import { createAnthropicProvider } from "./anthropic";
import { createMockProvider } from "./mock";
import { AiError, type AiProvider, type AiPurpose } from "./types";

/* ─────────────────────────────── Auswahl des Anbieters ─────────────────────────────── */

type Store = { override?: AiProvider | null; cached?: { key: string; provider: AiProvider } };
const globalStore = globalThis as typeof globalThis & { __thinkleAi?: Store };
const store: Store = (globalStore.__thinkleAi ??= {});

function configured(): "mock" | "anthropic" | null {
  if (env.AI_PROVIDER === "mock") return "mock";
  if (env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

/**
 * Gibt es eine KI? Ohne Schlüssel und ohne Beispiel-Anbieter blendet die Oberfläche alles aus,
 * was mit KI-Agenten und KI-Moderation zu tun hat.
 */
export function aiEnabled(): boolean {
  if (store.override !== undefined) return store.override !== null;
  return configured() !== null;
}

/** Der eingestellte Anbieter. Wirft `AiError("not_configured")`, wenn es keinen gibt. */
export function getAiProvider(): AiProvider {
  if (store.override !== undefined) {
    if (store.override === null) throw new AiError("not_configured");
    return store.override;
  }
  const kind = configured();
  if (!kind) throw new AiError("not_configured");
  const key = kind === "mock" ? "mock" : `anthropic:${env.AI_MODEL ?? ""}`;
  if (store.cached?.key !== key) {
    store.cached = {
      key,
      provider:
        kind === "mock"
          ? createMockProvider()
          : createAnthropicProvider({ apiKey: env.ANTHROPIC_API_KEY ?? "", model: env.AI_MODEL }),
    };
  }
  return store.cached.provider;
}

/**
 * Prüft ohne Kosten, ob Schlüssel und Modell beim Anbieter gelten. Läuft einmal beim Start des
 * Servers (`src/instrumentation.ts`) und zu Beginn des Probelaufs (`scripts/ai-check.ts`); was dabei
 * auffällt, steht im Protokoll und oben unter /admin. `null` heißt: nichts auszusetzen (oder nichts
 * zu prüfen: keine KI eingerichtet, Beispiel-Anbieter).
 */
export async function checkAiSetup(): Promise<AiError | null> {
  if (!aiEnabled()) return null;
  const provider = getAiProvider();
  return provider.check ? provider.check() : null;
}

/**
 * Nur für Tests: ersetzt den Anbieter (`null` = „keine KI eingerichtet“, `undefined` = wieder die
 * Einstellung aus der Umgebung).
 */
export function setAiProviderForTests(provider: AiProvider | null | undefined): void {
  store.override = provider;
}

/**
 * Eine Zeile je KI-Aufruf für das Server-Protokoll: Zweck, Modell, Token, Ausgang. Weder Prompt
 * noch Antwort noch ein Konto stehen darin.
 */
export function logAiCall(entry: { purpose: AiPurpose; model: string; inputTokens: number; outputTokens: number; outcome: string }): void {
  if (env.NODE_ENV === "test") return;
  console.info(
    `[ki] ${entry.purpose} modell=${entry.model || "-"} eingabe=${entry.inputTokens} ausgabe=${entry.outputTokens} ergebnis=${entry.outcome}`,
  );
}
