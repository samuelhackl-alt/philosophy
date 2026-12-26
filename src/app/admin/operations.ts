import "server-only";

import { gt, sql } from "drizzle-orm";

import { db, schema } from "@/db";
import { env, isProduction } from "@/lib/env";
import { aiEnabled, getAiProvider, MODERATION_REVIEWS_PER_DAY } from "@/server/ai";
import { DEFAULT_AI_MODEL } from "@/server/ai/anthropic";
import { MOCK_MODEL } from "@/server/ai/mock";
import { type DemoStats, demoStats } from "@/server/demo";
import { mailIsConfigured } from "@/server/mail";

const { moderationReviews, agentDrafts } = schema;

const DAY_MS = 24 * 60 * 60 * 1000;

export type OperationsView = {
  ai:
    | { enabled: false }
    | {
        enabled: true;
        /** „anthropic“ oder der Beispiel-Anbieter */
        provider: string;
        isMock: boolean;
        model: string;
        /** Verbrauch der letzten 24 Stunden */
        reviews: number;
        reviewLimit: number;
        agentDrafts: number;
        inputTokens: number;
        outputTokens: number;
      };
  /** `logsAll`: ohne Versand steht jede Nachricht im Protokoll (Ausprobieren, MAIL_LOG_LINKS) – sonst nur die an Adressen aus ADMIN_EMAILS */
  mail: { configured: boolean; from: string | null; logsAll: boolean };
  demo: DemoStats;
};

/** Der Stand des Betriebs für die Moderation. Nur hinter `requireAdmin` aufrufen. */
export function getOperations(now: number = Date.now()): OperationsView {
  const mail = { configured: mailIsConfigured(), from: env.MAIL_FROM ?? null, logsAll: !isProduction || env.MAIL_LOG_LINKS === "1" };
  const demo = demoStats();
  if (!aiEnabled()) return { ai: { enabled: false }, mail, demo };

  const since = now - DAY_MS;
  const usage = (table: typeof moderationReviews | typeof agentDrafts) =>
    db
      .select({
        total: sql<number>`count(*)`,
        input: sql<number>`coalesce(sum(${table.inputTokens}), 0)`,
        output: sql<number>`coalesce(sum(${table.outputTokens}), 0)`,
      })
      .from(table)
      .where(gt(table.createdAt, since))
      .get() ?? { total: 0, input: 0, output: 0 };
  const reviews = usage(moderationReviews);
  const drafts = usage(agentDrafts);

  const provider = getAiProvider().name;
  const isMock = env.AI_PROVIDER === "mock";
  return {
    ai: {
      enabled: true,
      provider,
      isMock,
      model: isMock ? MOCK_MODEL : (env.AI_MODEL ?? DEFAULT_AI_MODEL),
      reviews: reviews.total,
      reviewLimit: MODERATION_REVIEWS_PER_DAY,
      agentDrafts: drafts.total,
      inputTokens: reviews.input + drafts.input,
      outputTokens: reviews.output + drafts.output,
    },
    mail,
    demo,
  };
}
