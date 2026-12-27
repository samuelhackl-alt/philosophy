import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Weder Schlüssel noch Beispiel-Anbieter: die KI ist nicht eingerichtet.
vi.hoisted(() => {
  delete process.env.AI_PROVIDER;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.AI_MODEL;
});

import { db, schema } from "@/db";
import { env } from "@/lib/env";
import { newId } from "@/lib/ids";
import {
  AiError,
  aiEnabled,
  checkAiSetup,
  getAiProvider,
  latestReviewFor,
  regenerateAgentDraft,
  requestAgentDraft,
  requestModerationReview,
  runAgentDraft,
  runModerationReview,
  setAiProviderForTests,
} from "@/server/ai";
import { createThinkle } from "@/server/posts/mutations";

import { makeUser } from "../helpers/factories";

let memberId: string, postId: string;
const settings = env as { AI_PROVIDER?: string; ANTHROPIC_API_KEY?: string };

beforeAll(() => {
  memberId = makeUser("helene").id;
  const post = createThinkle({ authorId: memberId, kind: "text", body: "Ein Gedanke ohne KI." });
  if (!post.ok) throw new Error(post.error);
  postId = post.id;
});

afterEach(() => {
  setAiProviderForTests(undefined);
  settings.AI_PROVIDER = undefined;
  settings.ANTHROPIC_API_KEY = undefined;
});

describe("ohne eingerichtete KI", () => {
  it("meldet, dass es keine KI gibt", () => {
    expect(aiEnabled()).toBe(false);
    expect(() => getAiProvider()).toThrowError(AiError);
    try {
      getAiProvider();
    } catch (error) {
      expect(error).toMatchObject({ kind: "not_configured", userMessage: "Die KI ist auf dieser Plattform gerade nicht eingerichtet." });
    }
  });

  it("legt weder Entwürfe noch Prüfungen an", () => {
    const draft = requestAgentDraft({ postId, role: "rueckfrage", userId: memberId });
    expect(draft).toEqual({ ok: false, error: "Die KI-Agenten sind auf dieser Plattform gerade nicht eingerichtet." });
    const review = requestModerationReview({ postId, trigger: "report" });
    expect(review).toEqual({ ok: false, error: "Die KI-Moderation ist auf dieser Plattform gerade nicht eingerichtet." });
    expect(db.select().from(schema.agentDrafts).all()).toHaveLength(0);
    expect(db.select().from(schema.moderationReviews).all()).toHaveLength(0);
  });

  it("lässt Entwürfe und Prüfungen scheitern, wenn die KI nachträglich abgeschaltet wurde", async () => {
    const draftId = newId();
    const reviewId = newId();
    db.insert(schema.agentDrafts).values({ id: draftId, postId, requestedBy: memberId, role: "gegenrede", status: "ready", body: "Alter Entwurf.", createdAt: Date.now() }).run();
    expect(regenerateAgentDraft(draftId, memberId)).toMatchObject({ ok: false });

    db.update(schema.agentDrafts).set({ status: "pending" }).run();
    db.insert(schema.moderationReviews).values({ id: reviewId, postId, trigger: "manual", status: "pending", createdAt: Date.now() }).run();
    expect(await runAgentDraft(draftId)).toEqual({ ok: true, status: "failed" });
    expect(await runModerationReview(reviewId)).toEqual({ ok: true, status: "failed" });
    expect(latestReviewFor(postId)).toMatchObject({ status: "failed", verdict: null });
  });
});

describe("Einstellung über die Umgebung", () => {
  it("schaltet mit AI_PROVIDER=mock den Beispiel-Anbieter ein", () => {
    settings.AI_PROVIDER = "mock";
    expect(aiEnabled()).toBe(true);
    expect(getAiProvider().name).toBe("mock");
  });

  it("nimmt mit einem Schlüssel den echten Anbieter, ohne ihn anzusprechen", () => {
    settings.ANTHROPIC_API_KEY = "sk-ant-test";
    expect(aiEnabled()).toBe(true);
    expect(getAiProvider().name).toBe("anthropic");
    // Der Beispiel-Anbieter hat Vorrang, wenn beides gesetzt ist.
    settings.AI_PROVIDER = "mock";
    expect(getAiProvider().name).toBe("mock");
  });

  it("bleibt ohne Schlüssel aus, auch wenn „anthropic“ gewählt ist", () => {
    settings.AI_PROVIDER = "anthropic";
    expect(aiEnabled()).toBe(false);
  });

  it("prüft die Einrichtung nur beim echten Anbieter – ohne KI und beim Beispiel-Anbieter gibt es nichts zu prüfen", async () => {
    setAiProviderForTests(undefined);
    expect(await checkAiSetup()).toBeNull();
    settings.AI_PROVIDER = "mock";
    expect(await checkAiSetup()).toBeNull();
    // Ein ersetzter Anbieter wird gefragt; was er meldet, kommt unverändert zurück.
    const failure = new AiError("auth");
    setAiProviderForTests({ name: "probe", generate: async () => { throw failure; }, check: async () => failure });
    expect(await checkAiSetup()).toBe(failure);
    setAiProviderForTests(null);
    expect(await checkAiSetup()).toBeNull();
  });
});
