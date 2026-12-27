import "server-only";

/**
 * KI auf dem Server: KI-Agenten (Entwürfe mit menschlicher Freigabe) und KI-Moderation
 * (Empfehlung „Veto“ oder „kein Veto“, über die ein Mensch entscheidet).
 *
 *   import { aiEnabled, requestAgentDraft, approveAgentDraft } from "@/server/ai";
 *
 * Ohne Schlüssel (ANTHROPIC_API_KEY) und ohne Beispiel-Anbieter (AI_PROVIDER=mock) ist
 * `aiEnabled()` falsch; die Oberfläche blendet dann alles aus, was mit KI zu tun hat.
 */
export {
  type AgentDraftListItem,
  type AgentDraftView,
  agentQuota,
  approveAgentDraft,
  discardAgentDraft,
  getAgentDraftStatus,
  getOpenAgentDraft,
  listAgentDrafts,
  regenerateAgentDraft,
  requestAgentDraft,
  type RequestAgentDraftInput,
  runAgentDraft,
} from "./agents";
export {
  decideModerationReview,
  latestReviewFor,
  listModerationReviews,
  MODERATION_REVIEWS_PER_DAY,
  type ModerationReviewFilter,
  type ModerationReviewListItem,
  type ModerationReviewView,
  requestModerationReview,
  type RequestModerationReviewInput,
  runModerationReview,
  vetoHideReason,
} from "./moderation";
export { aiSetupWarnings, type AiSetupProblem, lastAiSetupProblem } from "./health";
export { aiEnabled, checkAiSetup, getAiProvider, setAiProviderForTests } from "./provider";
export { settleAiRuns } from "./runs";
export { AI_USAGE_WINDOW_MS, countAiUsage } from "./usage";
export { AiError, type AiErrorKind, type AiProvider, type AiPurpose, type AiRequest, type AiResponse } from "./types";
