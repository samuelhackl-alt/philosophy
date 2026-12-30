import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Der Beispiel-Anbieter muss eingestellt sein, bevor die Umgebung gelesen wird: Die Actions der
// KI-Agenten antworten sonst allen gleich mit „nicht eingerichtet“ und prüfen nichts weiter.
vi.hoisted(() => {
  process.env.AI_PROVIDER = "mock";
  delete process.env.ANTHROPIC_API_KEY;
});

// Die Anfrage, wie Next.js sie den Actions zeigt (Cookies, Kopfzeilen, Weiterleitungen): siehe Hilfsdatei.
vi.mock("next/headers", async () => (await import("../helpers/next-request")).nextHeaders);
vi.mock("next/navigation", async () => (await import("../helpers/next-request")).nextNavigation);
vi.mock("next/cache", async () => (await import("../helpers/next-request")).nextCache);

import {
  approveAgentDraftAction,
  discardAgentDraftAction,
  getAgentDraftAction,
  regenerateAgentDraftAction,
  requestAgentDraftAction,
} from "@/app/_actions/agents";
import {
  checkUsernameAction,
  loginAction,
  logoutAction,
  registerAction,
  requestPasswordResetAction,
  resendVerificationAction,
  resetPasswordAction,
  suggestUsernameAction,
  verifyEmailAction,
} from "@/app/_actions/auth";
import { loadReplyTargetAction, suggestTopicsAction } from "@/app/_actions/compose";
import {
  discardEssayChangesAction,
  publishEssayAction,
  saveEssayDraftAction,
  setEssayFeaturedAction,
  startEssayAction,
  unpublishEssayAction,
} from "@/app/_actions/essays";
import { markNotificationsReadAction } from "@/app/_actions/notifications";
import { bookmarkFormAction, createThinkleAction, deletePostAction, resonanceFormAction, setBookmarkAction, setResonanceAction } from "@/app/_actions/posts";
import { reportAction } from "@/app/_actions/reports";
import {
  changePasswordAction,
  deleteAccountAction,
  removeAvatarAction,
  revokeOtherSessionsAction,
  revokeSessionAction,
  saveTopicFollowsAction,
  setAvatarAction,
  updateProfileAction,
} from "@/app/_actions/settings";
import { followFormAction, setFollowAction, setTopicFollowAction, topicFollowFormAction } from "@/app/_actions/social";
import { loadAuthorPage, loadLibraryPage, loadRepliesPage, loadStreamPage, loadTopicPage, stillPublicPosts } from "@/app/_actions/stream";
import { setThemeAction, setThemeChoice } from "@/app/_actions/theme";
import { setDenkraumView } from "@/app/_actions/view";
import {
  confirmVetoAction,
  deleteTopicAction,
  dismissReportAction,
  hideReportedAction,
  reinstateAccountAction,
  rejectReviewAction,
  removeDemoAction,
  requestReviewAction,
  saveTopicAction,
  seedDemoAction,
  suspendAccountAction,
  unhidePostAction,
} from "@/app/admin/actions";
import { limits } from "@/config/site";
import { db, getSqlite, schema } from "@/db";
import { initialThinkleFormState } from "@/lib/action-result";
import { htmlFragmentToDoc } from "@/lib/essay";
import { initialFormState } from "@/lib/form-state";
import { requestAgentDraft, requestModerationReview, runAgentDraft, runModerationReview, settleAiRuns } from "@/server/ai";
import { createAuthToken } from "@/server/auth/tokens";
import { createEssayDraft, getEssayForEdit, publishEssay, saveEssayDraft } from "@/server/essays";
import { lastMailFor } from "@/server/mail";
import { mediaDir } from "@/server/media/files";
import { createReport } from "@/server/moderation";
import { setFollow } from "@/server/people";
import { createThinkle, hidePost, setBookmark, setResonance } from "@/server/posts/mutations";
import { getThread } from "@/server/posts/queries";
import { RATE, resetAllRateLimits } from "@/server/rate-limit";
import { listTopicRefs, setTopicFollow } from "@/server/topics";

import { databaseSnapshot, rowsMentioning } from "../helpers/database";
import { makeMedia, makeUser, quickPasswordHash } from "../helpers/factories";
import { asGuest, asMember, form, makeSession, NotFoundSignal, RedirectSignal, visit } from "../helpers/next-request";

/**
 * Die Server Actions selbst: Jede prüft Sitzung und Besitz auf dem Server und schickt ihre Eingabe
 * durch zod – gleich, was die Oberfläche anbietet. Diese Datei ruft sie so auf, wie es jemand täte,
 * der die Anfrage von Hand baut: als Gast, mit dem Konto eines anderen, mit unsinnigen Angaben.
 * Die Fachfunktionen dahinter haben ihre eigenen Tests (posts, essays, ai-agents, moderation …).
 */

type Person = { id: string; isAdmin: boolean };
const PASSWORD = { anna: "annas-langes-passwort", bert: "berts-langes-passwort" };

let anna: Person, bert: Person, chefin: Person;
let topicId: string, secondTopicId: string;
/** Was Anna gehört – das Ziel aller Versuche von Gästen und von Bert. */
let annaPost: string, annaHidden: string, annaMedia: string, annaDraft: string, annaEssay: string, annaAgentDraft: string, annaOtherSession: string, annaNotification: string;
let bertReply: string, bertPost: string;
let reportId: string, reviewId: string;

function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`unerwarteter Fehler: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

function thinkle(author: Person, body: string, replyToId?: string): string {
  return must(createThinkle({ authorId: author.id, kind: "text", body, replyToId })).id;
}

function essayJson(marker: string): string {
  const filler = Array.from({ length: 180 }, (_, index) => `wort${index}`).join(" ");
  return JSON.stringify(htmlFragmentToDoc(`<h2>Der Anfang</h2><p>${marker} ${filler}</p>`));
}

function revisionOf(essayId: string, ownerId: string): number {
  return getEssayForEdit(essayId, ownerId)!.revision;
}

function draftInput(essayId: string, ownerId: string, title: string) {
  return { title, subtitle: "", doc: essayJson(title), topicIds: [topicId], revision: revisionOf(essayId, ownerId) };
}

/** Ruft `run` auf und prüft, dass die Datenbank danach genau so aussieht wie davor – auch wenn `run` abbricht. */
async function withoutTrace<T>(run: () => Promise<T>): Promise<T> {
  const before = databaseSnapshot();
  try {
    return await run();
  } finally {
    expect(databaseSnapshot()).toEqual(before);
  }
}

/** Das Ziel einer Weiterleitung (`redirect()`), mit der eine Action endet. */
async function redirectOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof RedirectSignal) return error.path;
    throw error;
  }
  throw new Error("Weiterleitung erwartet, aber die Action hat geantwortet.");
}

const PNG = new File([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")], "bild.png", { type: "image/png" });
const NEEDS_LOGIN = expect.objectContaining({ ok: false, needsLogin: true });
const REFUSED = expect.objectContaining({ ok: false });

beforeAll(async () => {
  anna = makeUser("anna", { passwordHash: quickPasswordHash(PASSWORD.anna), emailVerifiedAt: Date.now() });
  bert = makeUser("bert", { passwordHash: quickPasswordHash(PASSWORD.bert), emailVerifiedAt: Date.now() });
  chefin = makeUser("chefin", { role: "admin", emailVerifiedAt: Date.now() });
  [topicId, secondTopicId] = listTopicRefs().map((topic) => topic.id) as [string, string];

  annaPost = thinkle(anna, "Wer langsam liest, denkt mit dem Text und nicht nur über ihn.");
  bertPost = thinkle(bert, "Ein Gedanke von Bert, zu dem Anna etwas sagen könnte.");
  bertReply = thinkle(bert, "Oder der Text denkt mit dir – je nachdem, wer wem zuhört.", annaPost);
  annaHidden = thinkle(anna, "Diese Thinkle hat die Moderation ausgeblendet.");
  must(hidePost(annaHidden, "Zum Test ausgeblendet."));
  annaMedia = makeMedia(anna.id, "audio");

  // Ein Entwurf, der nie veröffentlicht wurde …
  annaDraft = must(createEssayDraft(anna.id)).id;
  must(saveEssayDraft(annaDraft, anna.id, draftInput(annaDraft, anna.id, "Annas Entwurf")));
  // … und ein veröffentlichter Essay mit einer Änderung, die noch nicht öffentlich ist.
  annaEssay = must(createEssayDraft(anna.id)).id;
  must(saveEssayDraft(annaEssay, anna.id, draftInput(annaEssay, anna.id, "Annas Essay")));
  must(publishEssay(annaEssay, anna.id));
  must(saveEssayDraft(annaEssay, anna.id, draftInput(annaEssay, anna.id, "Annas Essay, überarbeitet")));

  // Ein fertiger Entwurf eines KI-Agenten, den Anna angefordert hat.
  annaAgentDraft = must(requestAgentDraft({ postId: bertReply, role: "rueckfrage", userId: anna.id }, { start: false })).draft.id;
  must(await runAgentDraft(annaAgentDraft));

  // Bert hat Annas Thinkle gemeldet; die KI-Moderation hat dazu eine Empfehlung abgegeben.
  reportId = must(createReport({ reporterId: bert.id, targetType: "post", targetId: annaPost, reason: "spam" })).id;
  reviewId = must(requestModerationReview({ postId: annaPost, reportId, trigger: "report" }, { start: false })).id;
  must(await runModerationReview(reviewId));

  annaOtherSession = makeSession(anna.id).id;
  annaNotification = db.select({ id: schema.notifications.id }).from(schema.notifications).where(eq(schema.notifications.userId, anna.id)).all()[0]!.id;
});

beforeEach(() => {
  resetAllRateLimits();
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(async () => {
  await settleAiRuns();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/* ─────────────────────────────── Gäste ─────────────────────────────── */

describe("Ohne Sitzung: jede Action lehnt ab, und die Datenbank bleibt, wie sie ist", () => {
  // Alle Aufrufe zielen auf etwas, das es gibt – ohne die Prüfung der Sitzung würde sich etwas ändern.
  const cases: Array<[name: string, run: () => Promise<unknown>, expected: unknown]> = [
    ["createThinkleAction", () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Ein Gedanke ohne Konto." })), { ok: false, needsLogin: true, message: "Melde dich an, um eine Thinkle zu teilen." }],
    ["createThinkleAction (Antwort)", () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Eine Antwort ohne Konto.", replyToId: annaPost })), { ok: false, needsLogin: true, message: "Melde dich an, um zu antworten." }],
    ["setResonanceAction", () => setResonanceAction(annaPost, true), NEEDS_LOGIN],
    ["setBookmarkAction", () => setBookmarkAction(annaPost, true), NEEDS_LOGIN],
    ["deletePostAction", () => deletePostAction(annaPost), NEEDS_LOGIN],
    ["setFollowAction", () => setFollowAction(anna.id, true), NEEDS_LOGIN],
    ["setTopicFollowAction", () => setTopicFollowAction(topicId, true), NEEDS_LOGIN],
    ["reportAction", () => reportAction(initialFormState, form({ targetType: "post", targetId: annaPost, reason: "spam", details: "" })), { ok: false, message: "Melde dich an, um etwas zu melden.", values: { reason: "spam", details: "" } }],
    ["markNotificationsReadAction", () => markNotificationsReadAction(), NEEDS_LOGIN],
    ["markNotificationsReadAction (bestimmte)", () => markNotificationsReadAction([annaNotification]), NEEDS_LOGIN],
    ["requestAgentDraftAction", () => requestAgentDraftAction(annaPost, "gegenrede"), NEEDS_LOGIN],
    ["getAgentDraftAction", () => getAgentDraftAction(bertReply), NEEDS_LOGIN],
    ["approveAgentDraftAction", () => approveAgentDraftAction(annaAgentDraft), NEEDS_LOGIN],
    ["regenerateAgentDraftAction", () => regenerateAgentDraftAction(annaAgentDraft), NEEDS_LOGIN],
    ["discardAgentDraftAction", () => discardAgentDraftAction(annaAgentDraft), NEEDS_LOGIN],
    ["saveEssayDraftAction", () => saveEssayDraftAction(annaDraft, draftInput(annaDraft, anna.id, "Von einem Gast")), expect.objectContaining({ ok: false, code: "signed_out" })],
    ["publishEssayAction", () => publishEssayAction(annaDraft), expect.objectContaining({ ok: false, code: "signed_out" })],
    ["unpublishEssayAction", () => unpublishEssayAction(annaEssay), NEEDS_LOGIN],
    ["discardEssayChangesAction", () => discardEssayChangesAction(annaEssay), NEEDS_LOGIN],
    ["setEssayFeaturedAction", () => setEssayFeaturedAction(annaEssay, true), NEEDS_LOGIN],
    // Die Sitzung endete, während jemand schrieb: Was im Formular stand, kommt zurück – sonst setzte die Antwort die Felder auf den alten Stand.
    ["updateProfileAction", () => updateProfileAction(initialFormState, form({ displayName: "Niemand", tagline: "Eine neue Kurzzeile", bio: "Lange getippt, nie gespeichert.", website: "" })), { ok: false, message: "Deine Sitzung ist abgelaufen. Bitte melde dich neu an.", values: { displayName: "Niemand", tagline: "Eine neue Kurzzeile", bio: "Lange getippt, nie gespeichert.", website: "" } }],
    ["setAvatarAction", () => setAvatarAction(initialFormState, form({ avatar: PNG })), { ok: false, message: "Deine Sitzung ist abgelaufen. Bitte melde dich neu an." }],
    ["removeAvatarAction", () => removeAvatarAction(), NEEDS_LOGIN],
    ["changePasswordAction", () => changePasswordAction(initialFormState, form({ current: PASSWORD.anna, password: "ein-ganz-neues-passwort" })), { ok: false, message: "Deine Sitzung ist abgelaufen. Bitte melde dich neu an." }],
    ["revokeSessionAction", () => revokeSessionAction(annaOtherSession), NEEDS_LOGIN],
    ["revokeOtherSessionsAction", () => revokeOtherSessionsAction(), NEEDS_LOGIN],
    ["deleteAccountAction", () => deleteAccountAction(initialFormState, form({ password: PASSWORD.anna })), { ok: false, message: "Deine Sitzung ist abgelaufen. Bitte melde dich neu an." }],
    ["resendVerificationAction", () => resendVerificationAction(), { ok: false, message: "Bitte melde dich zuerst an." }],
    ["suggestTopicsAction", () => suggestTopicsAction("Ein Text über Technik und Gesellschaft."), null],
    ["loadReplyTargetAction", () => loadReplyTargetAction(annaPost), null],
    ["loadLibraryPage", () => loadLibraryPage("beliebig"), NEEDS_LOGIN],
    ["loadStreamPage (Für dich)", () => loadStreamPage("fuer-dich", "beliebig"), NEEDS_LOGIN],
  ];

  for (const [name, run, expected] of cases) {
    it(name, async () => {
      asGuest();
      expect(await withoutTrace(run)).toEqual(expected);
    });
  }

  it("startEssayAction und saveTopicFollowsAction schicken zur Anmeldung – mit dem Weg zurück", async () => {
    asGuest();
    expect(await withoutTrace(() => redirectOf(() => startEssayAction(initialFormState, form({ replyToId: annaPost }))))).toBe("/anmelden?weiter=/schreiben");
    expect(await withoutTrace(() => redirectOf(() => saveTopicFollowsAction(form({ topic: [topicId], weiter: "/themen" }))))).toBe("/anmelden?weiter=/willkommen");
  });

  it("verifyEmailAction bestätigt nichts: der Link eines Kontos bleibt gültig, bis dessen Sitzung ihn einlöst", async () => {
    const fresh = makeUser("unbestaetigt");
    const token = createAuthToken(fresh.id, "verify_email");
    asGuest();
    expect(await withoutTrace(() => verifyEmailAction(initialFormState, form({ token })))).toEqual({ ok: false, errors: { account: "login" } });
    // Auch aus Berts Sitzung nicht – es ist nicht sein Konto.
    asMember(bert.id);
    expect(await withoutTrace(() => verifyEmailAction(initialFormState, form({ token })))).toEqual({ ok: false, errors: { account: "switch" } });
    asMember(fresh.id);
    expect(await verifyEmailAction(initialFormState, form({ token }))).toEqual({ ok: true, message: "Deine E-Mail-Adresse ist bestätigt." });
  });

  it("logoutAction endet auf der Startseite und räumt das Cookie ab, auch wenn es keine Sitzung gibt", async () => {
    const { written } = asGuest();
    expect(await withoutTrace(() => redirectOf(() => logoutAction()))).toBe("/");
    expect(written).toEqual([expect.objectContaining({ name: "sid", value: "", options: expect.objectContaining({ maxAge: 0 }) })]);
  });

  it("eine abgelaufene oder erfundene Sitzung zählt wie keine", async () => {
    const expired = makeSession(anna.id);
    db.update(schema.sessions).set({ expiresAt: Date.now() - 1 }).where(eq(schema.sessions.id, expired.id)).run();
    for (const secret of [expired.secret, "erfunden-".repeat(5), "x".repeat(201)]) {
      // Der Wert steht im Cookie, wie ihn ein Browser schicken würde.
      visit({ session: secret });
      expect(await deletePostAction(annaPost)).toEqual(NEEDS_LOGIN);
    }
    expect(db.select().from(schema.posts).where(eq(schema.posts.id, annaPost)).get()).toBeDefined();
  });

  it("ein gesperrtes Konto zählt wie keines, auch mit gültigem Cookie", async () => {
    const locked = makeUser("gesperrt");
    const own = thinkle(locked, "Geschrieben vor der Sperre.");
    asMember(locked.id);
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, locked.id)).run();
    expect(await withoutTrace(() => deletePostAction(own))).toEqual(NEEDS_LOGIN);
    expect(await withoutTrace(() => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Trotz Sperre." })))).toMatchObject({ ok: false, needsLogin: true });
  });

  it("was Gäste lesen dürfen, zeigt nur Öffentliches: keine Entwürfe, nichts Ausgeblendetes", async () => {
    asGuest({ client: "198.51.100.1" });
    const essays = must(await loadAuthorPage(anna.id, "essays", "beliebig"));
    expect(essays.posts.map((post) => post.id)).not.toContain(annaDraft);
    const thinkles = must(await loadAuthorPage(anna.id, "thinkles", "beliebig"));
    expect(thinkles.posts.map((post) => post.id)).not.toContain(annaHidden);
    const stream = must(await loadStreamPage("neu", "beliebig"));
    expect(stream.posts.map((post) => post.id)).not.toContain(annaHidden);
    const byTopic = must(await loadTopicPage(topicId, "neu", "beliebig"));
    expect(byTopic.posts.map((post) => post.id)).not.toContain(annaDraft);
    // Das Gespräch unter einem ausgeblendeten Beitrag oder einem Entwurf gibt es für Gäste nicht.
    expect(await loadRepliesPage(annaHidden, false, "beliebig")).toEqual({ ok: false, error: "Diesen Beitrag gibt es nicht mehr. Lade die Seite neu." });
    expect(await loadRepliesPage(annaDraft, false, "beliebig")).toEqual({ ok: false, error: "Diesen Beitrag gibt es nicht mehr. Lade die Seite neu." });
    expect(must(await loadRepliesPage(annaPost, false, "beliebig")).posts.every((post) => post.status === "published")).toBe(true);
    // Die Nachfrage einer gemerkten Liste nennt nur, was öffentlich ist – nichts über Entwürfe, Ausgeblendetes, Erfundenes.
    expect(must(await stillPublicPosts([annaHidden, annaPost, annaDraft, "gibtesnicht", bertPost])).ids.sort()).toEqual([annaPost, bertPost].sort());
  });

  it("die Darstellung dürfen auch Gäste wählen: ein Cookie mit „light“ oder „dark“, sonst nichts", async () => {
    const { written } = asGuest();
    await withoutTrace(() => setThemeChoice("dark"));
    await withoutTrace(() => setThemeAction(form({ theme: "light" })));
    await withoutTrace(() => setThemeChoice("system"));
    expect(written.map((cookie) => [cookie.name, cookie.value])).toEqual([["theme", "dark"], ["theme", "light"], ["theme", ""]]);
    expect(written[0]!.options).toMatchObject({ path: "/", sameSite: "lax", httpOnly: false });
  });

  it("die Ansicht des Denkraums merkt der Server auch für Gäste: ein Cookie mit „blasen“ oder „strom“, ein Jahr lang", async () => {
    const { written } = asGuest();
    await withoutTrace(() => setDenkraumView("strom"));
    await withoutTrace(() => setDenkraumView("blasen"));
    expect(written.map((cookie) => [cookie.name, cookie.value])).toEqual([["ansicht", "strom"], ["ansicht", "blasen"]]);
    // Dieselben Angaben wie beim Cookie der Darstellung – und so lange, wie /datenschutz es sagt.
    expect(written[0]!.options).toEqual({ path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", secure: false, httpOnly: false });
  });

  it("ob ein Benutzername frei ist, erfahren auch Gäste – mehr nicht", async () => {
    asGuest({ client: "198.51.100.2" });
    expect(await withoutTrace(() => checkUsernameAction("anna"))).toEqual({ available: false, message: "Dieser Benutzername ist schon vergeben." });
    expect(await withoutTrace(() => checkUsernameAction("noch_frei"))).toEqual({ available: true, message: "Dieser Benutzername ist frei." });
    expect(await withoutTrace(() => suggestUsernameAction("Anna"))).toMatch(/^anna\w+$/);
  });
});

/* ─────────────────────────────── Fremdes Konto ─────────────────────────────── */

describe("Mit dem Konto eines anderen: was Anna gehört, ändert Bert nicht", () => {
  const NOT_YOURS = "Diesen Essay gibt es nicht mehr, oder er gehört nicht zu deinem Konto.";

  const cases: Array<[name: string, run: () => Promise<unknown>, expected: unknown]> = [
    ["deletePostAction: fremde Thinkle", () => deletePostAction(annaPost), REFUSED],
    ["deletePostAction: fremder Essay-Entwurf", () => deletePostAction(annaDraft), REFUSED],
    ["saveEssayDraftAction", () => saveEssayDraftAction(annaDraft, draftInput(annaDraft, anna.id, "Gekapert")), { ok: false, code: "not_found", error: NOT_YOURS }],
    ["publishEssayAction", () => publishEssayAction(annaDraft), expect.objectContaining({ ok: false, error: NOT_YOURS })],
    ["publishEssayAction (Änderungen am veröffentlichten Essay)", () => publishEssayAction(annaEssay, revisionOf(annaEssay, anna.id)), expect.objectContaining({ ok: false, error: NOT_YOURS })],
    ["unpublishEssayAction", () => unpublishEssayAction(annaEssay), { ok: false, error: NOT_YOURS }],
    ["discardEssayChangesAction", () => discardEssayChangesAction(annaEssay), { ok: false, error: NOT_YOURS }],
    ["startEssayAction: fremde Thinkle ausbauen", () => startEssayAction(initialFormState, form({ originId: annaPost })), { ok: false, message: "Diese Thinkle ist nicht mehr verfügbar. Ausbauen kannst du nur eigene, veröffentlichte Thinkles." }],
    ["startEssayAction: Replik auf Ausgeblendetes", () => startEssayAction(initialFormState, form({ replyToId: annaHidden })), { ok: false, message: "Der Beitrag, auf den du antworten möchtest, ist nicht mehr verfügbar." }],
    ["setEssayFeaturedAction: nur die Moderation", () => setEssayFeaturedAction(annaEssay, true), { ok: false, error: "Das darf nur die Moderation." }],
    ["approveAgentDraftAction", () => approveAgentDraftAction(annaAgentDraft), REFUSED],
    ["regenerateAgentDraftAction", () => regenerateAgentDraftAction(annaAgentDraft), REFUSED],
    ["discardAgentDraftAction", () => discardAgentDraftAction(annaAgentDraft), REFUSED],
    ["getAgentDraftAction: der Entwurf eines anderen ist nicht zu sehen", () => getAgentDraftAction(bertReply), { ok: true, draft: null }],
    ["revokeSessionAction: fremde Sitzung", () => revokeSessionAction(annaOtherSession), { ok: true }],
    ["markNotificationsReadAction: fremde Mitteilung", () => markNotificationsReadAction([annaNotification]), { ok: true }],
    ["removeAvatarAction: nur das eigene Bild", () => removeAvatarAction(), { ok: true }],
    [
      "createThinkleAction: das Formular wurde für Anna gezeichnet (zweiter Tab, inzwischen ein anderes Konto)",
      () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "  Unter einem anderen Namen, als das Formular zeigt.\r\n", viewerId: anna.id })),
      { ok: false, message: "Du bist in diesem Browser inzwischen mit einem anderen Konto angemeldet. Lade die Seite neu, bevor du teilst.", values: { body: "Unter einem anderen Namen, als das Formular zeigt." } },
    ],
    [
      "createThinkleAction: … auch als Antwort – niemand wird benachrichtigt",
      () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Eine Antwort unter falschem Namen.", replyToId: annaPost, viewerId: anna.id })),
      { ok: false, message: "Du bist in diesem Browser inzwischen mit einem anderen Konto angemeldet. Lade die Seite neu, bevor du teilst.", values: { body: "Eine Antwort unter falschem Namen." } },
    ],
    ["createThinkleAction: fremde Aufnahme", () => createThinkleAction(initialThinkleFormState, form({ kind: "audio", body: "Mit Annas Aufnahme.", mediaId: annaMedia })), REFUSED],
    ["createThinkleAction: Antwort auf Ausgeblendetes", () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Antwort ins Leere.", replyToId: annaHidden })), REFUSED],
    ["createThinkleAction: Antwort auf einen Entwurf", () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Antwort auf Unveröffentlichtes.", replyToId: annaDraft })), REFUSED],
    ["setResonanceAction: Ausgeblendetes", () => setResonanceAction(annaHidden, true), REFUSED],
    ["setResonanceAction: Entwurf", () => setResonanceAction(annaDraft, true), REFUSED],
    ["requestAgentDraftAction: Ausgeblendetes", () => requestAgentDraftAction(annaHidden, "rueckfrage"), REFUSED],
    ["reportAction: Entwurf", () => reportAction(initialFormState, form({ targetType: "post", targetId: annaDraft, reason: "spam" })), REFUSED],
    ["loadReplyTargetAction: Entwurf", () => loadReplyTargetAction(annaDraft), null],
    ["loadReplyTargetAction: Ausgeblendetes", () => loadReplyTargetAction(annaHidden), null],
    ["loadRepliesPage: Ausgeblendetes", () => loadRepliesPage(annaHidden, false, "beliebig"), REFUSED],
    ["deleteAccountAction: mit dem Passwort der anderen", () => deleteAccountAction(initialFormState, form({ password: PASSWORD.anna })), { ok: false, errors: { password: "Das Passwort stimmt nicht." } }],
    ["changePasswordAction: mit dem Passwort der anderen", () => changePasswordAction(initialFormState, form({ current: PASSWORD.anna, password: "ein-ganz-neues-passwort" })), { ok: false, errors: { current: "Das aktuelle Passwort stimmt nicht." } }],
  ];

  for (const [name, run, expected] of cases) {
    it(name, async () => {
      // Annas Avatar gibt es, damit „nur das eigene Bild“ etwas zu verlieren hätte.
      db.insert(schema.userAvatars).values({ userId: anna.id, mime: "image/png", bytes: Buffer.from("89504e47", "hex"), updatedAt: 1 }).onConflictDoNothing().run();
      asMember(bert.id, { client: "198.51.100.3" });
      expect(await withoutTrace(run)).toEqual(expected);
    });
  }

  it("revokeOtherSessionsAction beendet nur die eigenen anderen Sitzungen", async () => {
    const annaBefore = db.select({ id: schema.sessions.id }).from(schema.sessions).where(eq(schema.sessions.userId, anna.id)).all();
    expect(annaBefore.length).toBeGreaterThan(0);
    const { sessionId } = asMember(bert.id);
    expect(await revokeOtherSessionsAction()).toEqual({ ok: true });
    expect(db.select({ id: schema.sessions.id }).from(schema.sessions).where(eq(schema.sessions.userId, bert.id)).all()).toEqual([{ id: sessionId }]);
    expect(db.select({ id: schema.sessions.id }).from(schema.sessions).where(eq(schema.sessions.userId, anna.id)).all()).toEqual(annaBefore);
  });

  it("Bibliothek und „Für dich“ gehören zur Sitzung, nicht zu einem Argument: Bert sieht nie Annas", async () => {
    must(setBookmark(anna.id, bertPost, true));
    must(setTopicFollow(anna.id, topicId, true));
    asMember(bert.id, { client: "198.51.100.4" });
    expect(must(await loadLibraryPage("beliebig")).posts).toEqual([]);
    asMember(anna.id, { client: "198.51.100.4" });
    expect(must(await loadLibraryPage("beliebig")).posts.map((post) => post.id)).toEqual([bertPost]);
  });

  it("die eigene ausgeblendete Thinkle und der eigene Entwurf bleiben für Anna selbst erreichbar", async () => {
    asMember(anna.id, { client: "198.51.100.5" });
    expect(must(await loadRepliesPage(annaHidden, false, "beliebig")).posts).toEqual([]);
    // Antworten lässt sich aber nur auf Veröffentlichtes.
    expect(await loadReplyTargetAction(annaHidden)).toBeNull();
    expect(await loadReplyTargetAction(annaPost)).toMatchObject({ id: annaPost });
  });

  it("die Nachfrage einer gemerkten Liste gilt für alle gleich: Listen zeigen auch der Verfasserin und einem fremden Konto nur Öffentliches", async () => {
    for (const member of [anna, bert]) {
      asMember(member.id, { client: "198.51.100.7" });
      expect(must(await stillPublicPosts([annaHidden, annaDraft, annaPost])).ids).toEqual([annaPost]);
    }
    // Wird das Konto gesperrt, ist keiner seiner Beiträge mehr öffentlich – und mit dem Entsperren sind sie es wieder.
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, anna.id)).run();
    asMember(bert.id, { client: "198.51.100.7" });
    expect(must(await stillPublicPosts([annaPost, bertPost])).ids).toEqual([bertPost]);
    db.update(schema.users).set({ status: "active" }).where(eq(schema.users.id, anna.id)).run();
    expect(must(await stillPublicPosts([annaPost, bertPost])).ids.sort()).toEqual([annaPost, bertPost].sort());
  });
});

/* ─────────────────────────────── Ungültige Eingaben ─────────────────────────────── */

describe("Unsinnige Eingaben: abgelehnt, bevor etwas geschieht", () => {
  const tooLong = "x".repeat(41);
  const INVALID = "Das hat nicht geklappt. Bitte lade die Seite neu und versuch es noch einmal.";
  const invalid = { ok: false, error: INVALID };
  // Was ein Browser nie schickt, aber eine von Hand gebaute Anfrage: andere Typen als erwartet.
  const not = <T,>(value: unknown) => value as T;

  const cases: Array<[name: string, run: () => Promise<unknown>, expected: unknown]> = [
    ["createThinkleAction: unbekannte Form", () => createThinkleAction(initialThinkleFormState, form({ kind: "bild", body: "Ein Text." })), { ok: false, message: INVALID, values: { body: "Ein Text." } }],
    ["createThinkleAction: riesiger Text", () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "a".repeat(10_001) })), { ok: false, message: INVALID, values: { body: "a".repeat(10_000) } }],
    ["createThinkleAction: leerer Text", () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "  \u200b " })), expect.objectContaining({ ok: false })],
    ["createThinkleAction: zu viele Themen", () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Ein Text.", topic: Array.from({ length: limits.topicsPerPost + 1 }, (_, index) => `thema${index}`) })), { ok: false, message: `Wähle höchstens ${limits.topicsPerPost} Themen.`, values: { body: "Ein Text." } }],
    ["createThinkleAction: überlange Kennung der Antwort", () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Ein Text.", replyToId: tooLong })), { ok: false, message: INVALID, values: { body: "Ein Text." } }],
    ["createThinkleAction: Audio ohne Aufnahme", () => createThinkleAction(initialThinkleFormState, form({ kind: "audio", body: "Beschreibung ohne Aufnahme." })), expect.objectContaining({ ok: false })],
    ["setResonanceAction: leere Kennung", () => setResonanceAction("", true), invalid],
    ["setResonanceAction: überlange Kennung", () => setResonanceAction(tooLong, true), invalid],
    ["setResonanceAction: kein Wahrheitswert", () => setResonanceAction(bertPost, not("ja")), invalid],
    ["setResonanceAction: Kennung ist kein Text", () => setResonanceAction(not({ id: bertPost }), true), invalid],
    ["setResonanceAction: unbekannter Beitrag", () => setResonanceAction("gibtesnicht", true), { ok: false, error: "Diesen Beitrag gibt es nicht mehr." }],
    ["setResonanceAction: eigener Beitrag", () => setResonanceAction(annaPost, true), { ok: false, error: "Eigenen Beiträgen kannst du keine Resonanz geben." }],
    ["setBookmarkAction: leere Kennung", () => setBookmarkAction("", true), invalid],
    ["setBookmarkAction: kein Wahrheitswert", () => setBookmarkAction(bertPost, not(1)), invalid],
    ["setBookmarkAction: unbekannter Beitrag", () => setBookmarkAction("gibtesnicht", true), REFUSED],
    ["deletePostAction: leere Kennung", () => deletePostAction(""), invalid],
    ["deletePostAction: Kennung ist eine Liste", () => deletePostAction(not([annaPost])), invalid],
    ["deletePostAction: unbekannter Beitrag", () => deletePostAction("gibtesnicht"), REFUSED],
    ["setFollowAction: überlange Kennung", () => setFollowAction(tooLong, true), invalid],
    ["setFollowAction: kein Wahrheitswert", () => setFollowAction(bert.id, not(null)), invalid],
    ["setFollowAction: sich selbst", () => setFollowAction(anna.id, true), { ok: false, error: "Dir selbst kannst du nicht folgen." }],
    ["setFollowAction: unbekanntes Konto", () => setFollowAction("gibtesnicht", true), { ok: false, error: "Dieses Profil gibt es nicht mehr." }],
    ["setTopicFollowAction: leere Kennung", () => setTopicFollowAction("", true), invalid],
    ["setTopicFollowAction: unbekanntes Thema", () => setTopicFollowAction("gibtesnicht", true), { ok: false, error: "Dieses Thema gibt es nicht mehr." }],
    ["reportAction: ohne Grund", () => reportAction(initialFormState, form({ targetType: "post", targetId: bertPost, reason: "" })), expect.objectContaining({ ok: false, errors: { reason: "Wähle einen Grund für die Meldung." } })],
    ["reportAction: erfundener Grund", () => reportAction(initialFormState, form({ targetType: "post", targetId: bertPost, reason: "langweilig" })), expect.objectContaining({ ok: false })],
    ["reportAction: erfundene Art von Ziel", () => reportAction(initialFormState, form({ targetType: "thema", targetId: topicId, reason: "spam" })), expect.objectContaining({ ok: false })],
    ["reportAction: „Sonstiges“ ohne Beschreibung", () => reportAction(initialFormState, form({ targetType: "post", targetId: bertPost, reason: "sonstiges", details: "   " })), expect.objectContaining({ ok: false, message: "Beschreib bitte kurz, worum es geht." })],
    ["reportAction: eigener Beitrag", () => reportAction(initialFormState, form({ targetType: "post", targetId: annaPost, reason: "spam" })), expect.objectContaining({ ok: false, message: "Eigene Beiträge kannst du nicht melden. Du kannst sie löschen." })],
    ["reportAction: eigenes Konto", () => reportAction(initialFormState, form({ targetType: "user", targetId: anna.id, reason: "spam" })), expect.objectContaining({ ok: false, message: "Dein eigenes Konto kannst du nicht melden." })],
    ["requestAgentDraftAction: erfundene Rolle", () => requestAgentDraftAction(bertPost, "dichter"), invalid],
    ["requestAgentDraftAction: leere Kennung", () => requestAgentDraftAction("", "rueckfrage"), invalid],
    ["getAgentDraftAction: überlange Kennung", () => getAgentDraftAction(tooLong), invalid],
    ["approveAgentDraftAction: leere Kennung", () => approveAgentDraftAction(""), invalid],
    ["approveAgentDraftAction: unbekannter Entwurf", () => approveAgentDraftAction("gibtesnicht"), REFUSED],
    ["regenerateAgentDraftAction: überlange Kennung", () => regenerateAgentDraftAction(tooLong), invalid],
    ["discardAgentDraftAction: Kennung ist kein Text", () => discardAgentDraftAction(not(42)), invalid],
    ["startEssayAction: überlange Kennung", () => startEssayAction(initialFormState, form({ originId: tooLong })), { ok: false, message: INVALID }],
    ["startEssayAction: ausbauen und Replik zugleich", () => startEssayAction(initialFormState, form({ originId: annaPost, replyToId: bertPost })), expect.objectContaining({ ok: false })],
    ["saveEssayDraftAction: negative Revision", () => saveEssayDraftAction(annaDraft, { ...draftInput(annaDraft, anna.id, "Neu"), revision: -1 }), { ok: false, code: "invalid", error: INVALID }],
    ["saveEssayDraftAction: gebrochene Revision", () => saveEssayDraftAction(annaDraft, { ...draftInput(annaDraft, anna.id, "Neu"), revision: 1.5 }), { ok: false, code: "invalid", error: INVALID }],
    ["saveEssayDraftAction: Titel ist kein Text", () => saveEssayDraftAction(annaDraft, { ...draftInput(annaDraft, anna.id, "Neu"), title: not(7) }), { ok: false, code: "invalid", error: INVALID }],
    ["saveEssayDraftAction: riesiger Titel", () => saveEssayDraftAction(annaDraft, { ...draftInput(annaDraft, anna.id, "Neu"), title: "t".repeat(2001) }), { ok: false, code: "invalid", error: INVALID }],
    ["saveEssayDraftAction: riesiges Dokument", () => saveEssayDraftAction(annaDraft, { ...draftInput(annaDraft, anna.id, "Neu"), doc: "d".repeat(1_300_001) }), { ok: false, code: "invalid", error: INVALID }],
    ["saveEssayDraftAction: Dokument ist kein JSON", () => saveEssayDraftAction(annaDraft, { ...draftInput(annaDraft, anna.id, "Neu"), doc: "<script>alert(1)</script>" }), expect.objectContaining({ ok: false, code: "invalid" })],
    ["saveEssayDraftAction: Dokument mit fremden Knoten", () => saveEssayDraftAction(annaDraft, { ...draftInput(annaDraft, anna.id, "Neu"), doc: JSON.stringify({ type: "doc", content: [{ type: "iframe", attrs: { src: "https://boese.example" } }] }) }), expect.objectContaining({ ok: false, code: "invalid" })],
    ["saveEssayDraftAction: 21 Themen", () => saveEssayDraftAction(annaDraft, { ...draftInput(annaDraft, anna.id, "Neu"), topicIds: Array.from({ length: 21 }, (_, index) => `thema${index}`) }), { ok: false, code: "invalid", error: INVALID }],
    ["saveEssayDraftAction: Angaben fehlen ganz", () => saveEssayDraftAction(annaDraft, not(null)), { ok: false, code: "invalid", error: INVALID }],
    ["saveEssayDraftAction: leere Kennung", () => saveEssayDraftAction("", draftInput(annaDraft, anna.id, "Neu")), { ok: false, code: "invalid", error: INVALID }],
    ["publishEssayAction: negative Revision", () => publishEssayAction(annaDraft, -1), { ok: false, code: "invalid", error: INVALID }],
    ["publishEssayAction: Revision als Text", () => publishEssayAction(annaDraft, not("3")), { ok: false, code: "invalid", error: INVALID }],
    ["publishEssayAction: veraltete Revision", () => publishEssayAction(annaDraft, revisionOf(annaDraft, anna.id) + 5), expect.objectContaining({ ok: false })],
    ["publishEssayAction: leere Kennung", () => publishEssayAction(""), { ok: false, code: "invalid", error: INVALID }],
    ["unpublishEssayAction: überlange Kennung", () => unpublishEssayAction(tooLong), invalid],
    ["unpublishEssayAction: eine Thinkle ist kein Essay", () => unpublishEssayAction(annaPost), REFUSED],
    ["discardEssayChangesAction: leere Kennung", () => discardEssayChangesAction(""), invalid],
    ["discardEssayChangesAction: nie veröffentlicht", () => discardEssayChangesAction(annaDraft), REFUSED],
    ["updateProfileAction: leerer Name", () => updateProfileAction(initialFormState, form({ displayName: " ", tagline: "", bio: "", website: "" })), expect.objectContaining({ ok: false, errors: { displayName: "Mindestens 2 Zeichen." } })],
    ["updateProfileAction: Name der Plattform", () => updateProfileAction(initialFormState, form({ displayName: "Moderation", tagline: "", bio: "", website: "" })), expect.objectContaining({ ok: false, errors: { displayName: "Dieser Name ist der Plattform vorbehalten. Bitte wähle einen anderen." } })],
    ["updateProfileAction: Adresse mit Skript", () => updateProfileAction(initialFormState, form({ displayName: "Anna", tagline: "", bio: "", website: "javascript:alert(1)" })), expect.objectContaining({ ok: false, errors: { website: expect.any(String) } })],
    ["setAvatarAction: keine Datei", () => setAvatarAction(initialFormState, form({ avatar: "kein-bild" })), { ok: false, errors: { avatar: "Bitte wähle ein Bild aus." } }],
    ["setAvatarAction: Text mit der Endung eines Bildes", () => setAvatarAction(initialFormState, form({ avatar: new File(["<svg onload=alert(1)>"], "bild.png", { type: "image/png" }) })), { ok: false, errors: { avatar: "Bitte nimm ein Bild im Format JPEG, PNG oder WebP." } }],
    ["setAvatarAction: zu groß", () => setAvatarAction(initialFormState, form({ avatar: new File([new Uint8Array(limits.avatarBytes + 1)], "bild.png", { type: "image/png" }) })), expect.objectContaining({ ok: false, errors: { avatar: expect.stringContaining("zu groß") } })],
    ["changePasswordAction: zu kurz", () => changePasswordAction(initialFormState, form({ current: PASSWORD.anna, password: "kurz" })), expect.objectContaining({ ok: false, errors: { password: expect.any(String) } })],
    ["changePasswordAction: dasselbe noch einmal", () => changePasswordAction(initialFormState, form({ current: PASSWORD.anna, password: PASSWORD.anna })), { ok: false, errors: { password: "Das neue Passwort muss sich vom aktuellen unterscheiden." } }],
    ["changePasswordAction: falsches aktuelles", () => changePasswordAction(initialFormState, form({ current: "ganz-sicher-falsch", password: "ein-ganz-neues-passwort" })), { ok: false, errors: { current: "Das aktuelle Passwort stimmt nicht." } }],
    ["revokeSessionAction: überlange Kennung", () => revokeSessionAction(tooLong), { ok: false, error: "Diese Sitzung gibt es nicht mehr." }],
    ["revokeSessionAction: Kennung ist kein Text", () => revokeSessionAction(not({ id: annaOtherSession })), { ok: false, error: "Diese Sitzung gibt es nicht mehr." }],
    ["deleteAccountAction: ohne Passwort", () => deleteAccountAction(initialFormState, form({})), { ok: false, errors: { password: "Das Passwort stimmt nicht." } }],
    ["deleteAccountAction: falsches Passwort", () => deleteAccountAction(initialFormState, form({ password: "ganz-sicher-falsch" })), { ok: false, errors: { password: "Das Passwort stimmt nicht." } }],
    ["deleteAccountAction: riesiges Passwort", () => deleteAccountAction(initialFormState, form({ password: "p".repeat(limits.passwordMax + 1) })), { ok: false, errors: { password: "Das Passwort stimmt nicht." } }],
    ["suggestTopicsAction: riesiger Text", () => suggestTopicsAction("t".repeat(10_001)), null],
    ["suggestTopicsAction: kein Text", () => suggestTopicsAction(not({ length: 3 })), null],
    ["loadReplyTargetAction: Pfad statt Kennung", () => loadReplyTargetAction("../../etc/passwd"), null],
    ["loadReplyTargetAction: unbekannter Beitrag", () => loadReplyTargetAction("gibtesnicht"), null],
    ["loadStreamPage: erfundener Reiter", () => loadStreamPage(not("alles"), "beliebig"), REFUSED],
    ["loadStreamPage: leerer Cursor", () => loadStreamPage("neu", ""), REFUSED],
    ["loadStreamPage: überlanger Cursor", () => loadStreamPage("neu", "c".repeat(81)), REFUSED],
    ["loadTopicPage: erfundene Reihenfolge", () => loadTopicPage(topicId, not("alt"), "beliebig"), REFUSED],
    ["loadAuthorPage: erfundener Reiter", () => loadAuthorPage(anna.id, not("entwuerfe"), "beliebig"), REFUSED],
    ["loadLibraryPage: Cursor ist kein Text", () => loadLibraryPage(not(12)), REFUSED],
    ["loadRepliesPage: Schalter ist kein Wahrheitswert", () => loadRepliesPage(annaPost, not("ja"), "beliebig"), REFUSED],
    ["loadRepliesPage: unbekannter Beitrag", () => loadRepliesPage("gibtesnicht", false, "beliebig"), REFUSED],
    ["stillPublicPosts: keine Liste", () => stillPublicPosts(not("abcdef")), REFUSED],
    ["stillPublicPosts: leere Liste", () => stillPublicPosts([]), REFUSED],
    ["stillPublicPosts: mehr als 500 Kennungen", () => stillPublicPosts(Array.from({ length: 501 }, () => annaPost)), REFUSED],
    ["stillPublicPosts: Kennung ist kein Text", () => stillPublicPosts([annaPost, not(12)]), REFUSED],
    ["stillPublicPosts: überlange Kennung", () => stillPublicPosts([tooLong]), REFUSED],
    ["verifyEmailAction: zu kurzer Wert", () => verifyEmailAction(initialFormState, form({ token: "kurz" })), expect.objectContaining({ ok: false, message: expect.stringContaining("abgelaufen") })],
    ["verifyEmailAction: erfundener Wert", () => verifyEmailAction(initialFormState, form({ token: "erfunden".repeat(5) })), expect.objectContaining({ ok: false, message: expect.stringContaining("abgelaufen") })],
  ];

  for (const [name, run, expected] of cases) {
    it(name, async () => {
      asMember(anna.id, { client: "198.51.100.6" });
      expect(await withoutTrace(run)).toEqual(expected);
    });
  }

  it("markNotificationsReadAction liest aus einer Liste nur Kennungen: alles andere fällt heraus, Fremdes bleibt ungelesen", async () => {
    asMember(bert.id);
    const before = databaseSnapshot();
    expect(await markNotificationsReadAction(not([annaNotification, 42, null, { id: annaNotification }, tooLong]))).toEqual({ ok: true });
    expect(databaseSnapshot()).toEqual(before);
  });

  it("die Darstellung nimmt nur „system“, „light“ und „dark“", async () => {
    const { written } = asGuest();
    await setThemeChoice(not("neon"));
    await setThemeChoice(not({ toString: () => "dark" }));
    await setThemeAction(form({ theme: "dark; Path=/admin" }));
    await setThemeAction(form({}));
    expect(written).toEqual([]);
  });

  it("die Ansicht des Denkraums nimmt nur „blasen“ und „strom“", async () => {
    const { written } = asGuest();
    await setDenkraumView(not("liste"));
    await setDenkraumView(not("strom; Path=/admin"));
    await setDenkraumView(not({ toString: () => "strom" }));
    await setDenkraumView(not(["strom"]));
    await setDenkraumView(not(undefined));
    expect(written).toEqual([]);
  });

  it("saveTopicFollowsAction folgt nur Themen, die es gibt, und leitet nur auf eigene Pfade weiter", async () => {
    const guest = makeUser("themenwahl");
    asMember(guest.id);
    expect(await redirectOf(() => saveTopicFollowsAction(form({ topic: [topicId, "gibtesnicht", tooLong, topicId], weiter: "//boese.example/x" })))).toBe("/");
    expect(db.select().from(schema.topicFollows).where(eq(schema.topicFollows.userId, guest.id)).all().map((row) => row.topicId)).toEqual([topicId]);
    asMember(guest.id);
    expect(await redirectOf(() => saveTopicFollowsAction(form({ topic: [secondTopicId], weiter: "/themen?ansicht=liste" })))).toBe("/themen?ansicht=liste");
    expect(db.select().from(schema.topicFollows).where(eq(schema.topicFollows.userId, guest.id)).all().map((row) => row.topicId)).toEqual([secondTopicId]);
  });

  describe("Anmelden, Konto erstellen, Passwort zurücksetzen", () => {
    const registration = { displayName: "Clara Neu", username: "clara_neu", email: "clara@example.org", password: "claras-langes-passwort", consent: "on" };
    const authCases: Array<[name: string, run: () => Promise<unknown>, expected: unknown]> = [
      ["loginAction: leer", () => loginAction(initialFormState, form({ identifier: "", password: "" })), expect.objectContaining({ ok: false, errors: expect.any(Object) })],
      ["loginAction: falsches Passwort", () => loginAction(initialFormState, form({ identifier: "anna", password: "ganz-sicher-falsch" })), { ok: false, message: "Die Zugangsdaten stimmen nicht. Bitte prüf E-Mail-Adresse oder Benutzername und Passwort.", values: { identifier: "anna" } }],
      ["loginAction: unbekanntes Konto – dieselbe Antwort", () => loginAction(initialFormState, form({ identifier: "niemand", password: "ganz-sicher-falsch" })), { ok: false, message: "Die Zugangsdaten stimmen nicht. Bitte prüf E-Mail-Adresse oder Benutzername und Passwort.", values: { identifier: "niemand" } }],
      ["registerAction: ohne Zustimmung", () => registerAction(initialFormState, form({ ...registration, consent: "" })), expect.objectContaining({ ok: false, errors: { consent: "Bitte stimme den Richtlinien und der Datenschutzerklärung zu." } })],
      ["registerAction: keine E-Mail-Adresse", () => registerAction(initialFormState, form({ ...registration, email: "clara-at-example.org" })), expect.objectContaining({ ok: false, errors: { email: "Das sieht nicht nach einer E-Mail-Adresse aus." } })],
      ["registerAction: vorbehaltener Name", () => registerAction(initialFormState, form({ ...registration, username: "admin" })), expect.objectContaining({ ok: false, errors: { username: expect.any(String) } })],
      ["registerAction: Passwort gleich dem Namen", () => registerAction(initialFormState, form({ ...registration, password: "clara_neu", username: "clara_neu" })), expect.objectContaining({ ok: false, errors: { password: expect.any(String) } })],
      ["registerAction: das Feld, das nur Programme ausfüllen", () => registerAction(initialFormState, form({ ...registration, homepage: "https://werbung.example" })), expect.objectContaining({ ok: false, message: "Das Konto konnte nicht erstellt werden. Bitte versuch es noch einmal." })],
      ["registerAction: vergebener Benutzername", () => registerAction(initialFormState, form({ ...registration, username: "anna" })), expect.objectContaining({ ok: false, errors: { username: expect.any(String) } })],
      ["checkUsernameAction: kein Text", () => checkUsernameAction(not(42)), expect.objectContaining({ available: false })],
      ["checkUsernameAction: zu kurz", () => checkUsernameAction("ab"), { available: false, message: `Mindestens ${limits.usernameMin} Zeichen.` }],
      ["suggestUsernameAction: kein Text", () => suggestUsernameAction(not(undefined)), ""],
      ["requestPasswordResetAction: keine E-Mail-Adresse", () => requestPasswordResetAction(initialFormState, form({ email: "keine-adresse" })), expect.objectContaining({ ok: false, errors: { email: "Das sieht nicht nach einer E-Mail-Adresse aus." } })],
      ["resetPasswordAction: zu kurzer Wert aus dem Link", () => resetPasswordAction(initialFormState, form({ token: "kurz", password: "ein-ganz-neues-passwort" })), expect.objectContaining({ ok: false, errors: { token: "Dieser Link ist ungültig. Fordere bitte einen neuen an." } })],
      ["resetPasswordAction: erfundener Wert", () => resetPasswordAction(initialFormState, form({ token: "erfunden".repeat(5), password: "ein-ganz-neues-passwort" })), expect.objectContaining({ ok: false, errors: { token: "Dieser Link ist abgelaufen oder wurde schon benutzt. Fordere bitte einen neuen an." } })],
    ];

    for (const [name, run, expected] of authCases) {
      it(name, async () => {
        const { written } = asGuest({ client: "198.51.100.7" });
        expect(await withoutTrace(run)).toEqual(expected);
        // Kein Cookie: niemand ist danach angemeldet.
        expect(written).toEqual([]);
      });
    }

    it("registerAction: nach jeder Ablehnung kommen Namen, Adresse und das Häkchen zurück – nie das Passwort", async () => {
      const kept = { displayName: "Clara Neu", username: "clara_neu", email: "clara@example.org", consent: "on" };
      const refusals: Array<Record<string, string>> = [
        { ...registration, email: "clara@firma" },
        { ...registration, username: "anna" },
        { ...registration, homepage: "https://werbung.example" },
        { ...registration, password: "kurz" },
      ];
      for (const fields of refusals) {
        asGuest({ client: "198.51.100.9" });
        const result = await withoutTrace(() => registerAction(initialFormState, form(fields)));
        expect(result.ok).toBe(false);
        expect(result.values).toEqual({ ...kept, email: fields.email, username: fields.username });
      }
      // Ohne Häkchen abgeschickt: es kommt auch ohne zurück.
      asGuest({ client: "198.51.100.9" });
      expect((await registerAction(initialFormState, form({ ...registration, consent: "" }))).values).toEqual({ ...kept, consent: "" });
      // Irgendein anderer Wert im Feld ist kein Häkchen.
      asGuest({ client: "198.51.100.9" });
      expect((await registerAction(initialFormState, form({ ...registration, consent: "ja" }))).values?.consent).toBe("");
    });

    it("resetPasswordAction: ein zu schwaches Passwort verbraucht den Link nicht", async () => {
      const token = createAuthToken(bert.id, "reset_password");
      asGuest({ client: "198.51.100.8" });
      expect(await withoutTrace(() => resetPasswordAction(initialFormState, form({ token, password: "kurz" })))).toEqual({ ok: false, errors: { password: expect.any(String) } });
      db.delete(schema.authTokens).where(and(eq(schema.authTokens.userId, bert.id), eq(schema.authTokens.type, "reset_password"))).run();
    });
  });
});

/* ─────────────────────────────── Umschalter als Formular ─────────────────────────────── */

describe("Resonanz, Bibliothek und Folgen als Formular (der Weg ohne Skript)", () => {
  // Jedes der vier Formulare mit etwas, das es gibt: der Kennung, die es umschaltet, und der Tabelle, in der das steht.
  const forms = (): Array<[name: string, action: (formData: FormData) => Promise<void>, id: string, rows: () => unknown[]]> => [
    ["resonanceFormAction", resonanceFormAction, annaPost, () => db.select().from(schema.resonances).where(eq(schema.resonances.postId, annaPost)).all()],
    ["bookmarkFormAction", bookmarkFormAction, annaPost, () => db.select().from(schema.bookmarks).where(eq(schema.bookmarks.postId, annaPost)).all()],
    ["followFormAction", followFormAction, anna.id, () => db.select().from(schema.follows).where(eq(schema.follows.followeeId, anna.id)).all()],
    ["topicFollowFormAction", topicFollowFormAction, topicId, () => db.select().from(schema.topicFollows).where(eq(schema.topicFollows.topicId, topicId)).all()],
  ];
  const BACK = "/?tab=neu&vor=abc#beitrag-xyz";

  it("Gäste landen bei der Anmeldung – mit dem Weg zurück an die Stelle, und nichts ändert sich", async () => {
    for (const [name, action, id] of forms()) {
      asGuest();
      expect(await withoutTrace(() => redirectOf(() => action(form({ id, on: "1", weiter: BACK })))), name).toBe(`/anmelden?weiter=${encodeURIComponent(BACK)}`);
      // Ohne Weg zurück (oder vom Denkraum): die Anmeldung ohne Ziel.
      asGuest();
      expect(await withoutTrace(() => redirectOf(() => action(form({ id, on: "1" })))), name).toBe("/anmelden");
    }
  });

  it("der Weg zurück ist nur ein eigener Pfad: eine fremde Adresse führt zum Denkraum, für Gäste zur Anmeldung ohne Ziel", async () => {
    const reader = makeUser("rueckweg");
    const foreign = ["https://boese.example/x", "//boese.example/x", "/\\boese.example", "/.//boese.example/x", "javascript:alert(1)", "boese.example", "x".repeat(501)];
    for (const [name, action, id] of forms()) {
      for (const weiter of foreign) {
        asGuest();
        expect(await redirectOf(() => action(form({ id, on: "1", weiter }))), `${name} als Gast: ${weiter.slice(0, 30)}`).toBe("/anmelden");
        asMember(reader.id, { client: "198.51.100.40" });
        expect(await redirectOf(() => action(form({ id, on: "1", weiter }))), `${name}: ${weiter.slice(0, 30)}`).toBe("/");
      }
    }
    // Aufräumen: was das Mitglied dabei umgeschaltet hat, wieder zurück.
    for (const [, action, id] of forms()) {
      asMember(reader.id, { client: "198.51.100.40" });
      await redirectOf(() => action(form({ id, on: "0", weiter: "/" })));
    }
  });

  it("unsinnige Angaben: die Seite kommt unverändert zurück", async () => {
    const tooLong = "x".repeat(41);
    for (const [name, action, id] of forms()) {
      const nonsense: Array<Record<string, string | File>> = [
        { id: "", on: "1" },
        { id: tooLong, on: "1" },
        { id: "gibtesnicht", on: "1" },
        { id, on: "ja" },
        { id, on: "true" },
        { id, on: "" },
        { id },
        { on: "1" },
        { id: PNG, on: "1" },
        {},
      ];
      for (const fields of nonsense) {
        asMember(bert.id, { client: "198.51.100.41" });
        expect(await withoutTrace(() => redirectOf(() => action(form({ ...fields, weiter: "/themen#thema-zeit" })))), `${name}: ${JSON.stringify(fields)}`).toBe("/themen#thema-zeit");
      }
    }
  });

  it("was dem Knopf verwehrt ist, bleibt es auch dem Formular: Ausgeblendetes, Entwürfe, das Eigene", async () => {
    const refused: Array<[name: string, run: () => Promise<void>]> = [
      ["Resonanz auf Ausgeblendetes", () => resonanceFormAction(form({ id: annaHidden, on: "1", weiter: "/" }))],
      ["Resonanz auf einen Entwurf", () => resonanceFormAction(form({ id: annaDraft, on: "1", weiter: "/" }))],
      ["Bibliothek: Entwurf", () => bookmarkFormAction(form({ id: annaDraft, on: "1", weiter: "/" }))],
    ];
    for (const [name, run] of refused) {
      asMember(bert.id, { client: "198.51.100.42" });
      expect(await withoutTrace(() => redirectOf(run)), name).toBe("/");
    }
    asMember(anna.id, { client: "198.51.100.42" });
    expect(await withoutTrace(() => redirectOf(() => resonanceFormAction(form({ id: annaPost, on: "1", weiter: `/t/${annaPost}` }))))).toBe(`/t/${annaPost}`);
    asMember(anna.id, { client: "198.51.100.42" });
    expect(await withoutTrace(() => redirectOf(() => followFormAction(form({ id: anna.id, on: "1", weiter: "/koepfe" }))))).toBe("/koepfe");
  });

  it("Gegenprobe: mit Konto schaltet jedes Formular um und führt zurück an die Stelle", async () => {
    const reader = makeUser("ohneskript");
    for (const [name, action, id, rows] of forms()) {
      const before = rows().length;
      asMember(reader.id, { client: "198.51.100.43" });
      expect(await redirectOf(() => action(form({ id, on: "1", weiter: BACK }))), name).toBe(BACK);
      expect(rows().length, name).toBe(before + 1);
      // Dasselbe noch einmal (zurück im Browser, erneut abgeschickt): es bleibt bei einem Eintrag.
      asMember(reader.id, { client: "198.51.100.43" });
      expect(await redirectOf(() => action(form({ id, on: "1", weiter: BACK }))), name).toBe(BACK);
      expect(rows().length, name).toBe(before + 1);
      asMember(reader.id, { client: "198.51.100.43" });
      expect(await redirectOf(() => action(form({ id, on: "0", weiter: BACK }))), name).toBe(BACK);
      expect(rows().length, name).toBe(before);
    }
  });

  it("dieselben Grenzen wie für den Knopf: nach dem letzten erlaubten Versuch ändert auch das Formular nichts mehr", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const eager = makeUser("ungeduldig");
    asMember(eager.id);
    // Resonanz und Bibliothek teilen sich 240 Versuche, Köpfe und Themen 120.
    for (let index = 0; index < RATE.reactionPerUser.limit; index += 1) await redirectOf(() => bookmarkFormAction(form({ id: annaPost, on: index % 2 === 0 ? "1" : "0", weiter: "/" })));
    expect(db.select().from(schema.bookmarks).where(eq(schema.bookmarks.userId, eager.id)).all()).toEqual([]);
    expect(await withoutTrace(() => redirectOf(() => bookmarkFormAction(form({ id: annaPost, on: "1", weiter: "/bibliothek" }))))).toBe("/bibliothek");
    expect(await withoutTrace(() => redirectOf(() => resonanceFormAction(form({ id: annaPost, on: "1", weiter: "/" }))))).toBe("/");
    for (let index = 0; index < RATE.followPerUser.limit; index += 1) await redirectOf(() => topicFollowFormAction(form({ id: topicId, on: index % 2 === 0 ? "1" : "0", weiter: "/" })));
    expect(await withoutTrace(() => redirectOf(() => topicFollowFormAction(form({ id: topicId, on: "1", weiter: "/themen" }))))).toBe("/themen");
    expect(await withoutTrace(() => redirectOf(() => followFormAction(form({ id: anna.id, on: "1", weiter: "/koepfe" }))))).toBe("/koepfe");
  });
});

/* ─────────────────────────────── Moderation ─────────────────────────────── */

describe("Die Actions der Moderation: nur mit Rechten, und nur mit gültigen Angaben", () => {
  const topicForm = () => form({ id: "", name: "Neues Thema", description: "Angelegt ohne Rechte.", hue: "120", position: "" });
  const INVALID = { ok: false, error: "Das hat nicht geklappt. Lade die Seite neu und versuch es noch einmal." };

  // Jede Zeile: ein Aufruf, der mit Rechten etwas ändern würde.
  const actions: Array<[name: string, run: () => Promise<unknown>]> = [
    ["confirmVetoAction", () => confirmVetoAction(reviewId)],
    ["rejectReviewAction", () => rejectReviewAction(reviewId)],
    ["hideReportedAction", () => hideReportedAction(reportId, { reason: "Ohne Rechte ausgeblendet." })],
    ["dismissReportAction", () => dismissReportAction(reportId, { all: true })],
    ["requestReviewAction", () => requestReviewAction(bertPost, null)],
    ["unhidePostAction", () => unhidePostAction(annaHidden)],
    ["saveTopicAction (anlegen)", () => saveTopicAction(initialFormState, topicForm())],
    ["saveTopicAction (ändern)", () => saveTopicAction(initialFormState, form({ id: topicId, name: "Umbenannt", description: "", hue: "10", position: "" }))],
    ["deleteTopicAction", () => deleteTopicAction(topicId)],
    ["suspendAccountAction", () => suspendAccountAction(anna.id)],
    ["reinstateAccountAction", () => reinstateAccountAction(anna.id)],
    ["seedDemoAction", () => seedDemoAction()],
    ["removeDemoAction", () => removeDemoAction()],
  ];

  for (const [name, run] of actions) {
    it(`${name}: Gäste gehen zur Anmeldung, Mitglieder sehen „nicht gefunden“`, async () => {
      asGuest();
      expect(await withoutTrace(() => redirectOf(run))).toBe("/anmelden?weiter=%2Fadmin");
      asMember(bert.id);
      await expect(withoutTrace(run)).rejects.toBeInstanceOf(NotFoundSignal);
    });
  }

  it("Rechte gelten, solange sie in der Datenbank stehen: ohne Rolle oder gesperrt ist Schluss", async () => {
    const former = makeUser("ehemalige", { role: "admin", emailVerifiedAt: Date.now() });
    asMember(former.id);
    db.update(schema.users).set({ role: "member" }).where(eq(schema.users.id, former.id)).run();
    await expect(withoutTrace(() => suspendAccountAction(anna.id))).rejects.toBeInstanceOf(NotFoundSignal);
    db.update(schema.users).set({ role: "admin", status: "suspended" }).where(eq(schema.users.id, former.id)).run();
    expect(await withoutTrace(() => redirectOf(() => suspendAccountAction(anna.id)))).toBe("/anmelden?weiter=%2Fadmin");
  });

  const invalidCases: Array<[name: string, run: () => Promise<unknown>, expected: unknown]> = [
    ["confirmVetoAction: Kennung mit Sonderzeichen", () => confirmVetoAction("../x"), INVALID],
    ["confirmVetoAction: unbekannte Prüfung", () => confirmVetoAction("gibtesnicht"), expect.objectContaining({ ok: false })],
    ["rejectReviewAction: Kennung ist kein Text", () => rejectReviewAction({ id: reviewId } as never), INVALID],
    ["hideReportedAction: überlanger Grund", () => hideReportedAction(reportId, { reason: "g".repeat(301) }), { ok: false, error: "Der Grund hat höchstens 300 Zeichen." }],
    ["hideReportedAction: Angaben fehlen", () => hideReportedAction("kurz", null as never), INVALID],
    ["hideReportedAction: unbekannte Meldung", () => hideReportedAction("gibtesnicht", {}), expect.objectContaining({ ok: false })],
    ["dismissReportAction: Schalter ist kein Wahrheitswert", () => dismissReportAction(reportId, { all: "ja" as never }), INVALID],
    ["requestReviewAction: Kennung der Meldung ungültig", () => requestReviewAction(annaPost, "!!"), INVALID],
    ["requestReviewAction: ausgeblendeter Beitrag", () => requestReviewAction(annaHidden, null), expect.objectContaining({ ok: false })],
    ["unhidePostAction: zu kurze Kennung", () => unhidePostAction("ab"), INVALID],
    ["deleteTopicAction: Großbuchstaben", () => deleteTopicAction("THEMA1"), INVALID],
    ["deleteTopicAction: Thema aus dem Grundbestand", () => deleteTopicAction(topicId), expect.objectContaining({ ok: false })],
    ["suspendAccountAction: leere Kennung", () => suspendAccountAction(""), INVALID],
    ["suspendAccountAction: sich selbst", () => suspendAccountAction(chefin.id), expect.objectContaining({ ok: false })],
    ["reinstateAccountAction: unbekanntes Konto", () => reinstateAccountAction("gibtesnicht"), expect.objectContaining({ ok: false })],
    ["saveTopicAction: Farbton ist keine Zahl", () => saveTopicAction(initialFormState, form({ id: "", name: "Farbenlehre", description: "", hue: "blau", position: "" })), expect.objectContaining({ ok: false, errors: { hue: "Der Farbton ist eine ganze Zahl von 0 bis 359." } })],
    ["saveTopicAction: Farbton außerhalb", () => saveTopicAction(initialFormState, form({ id: "", name: "Farbenlehre", description: "", hue: "400", position: "" })), expect.objectContaining({ ok: false, errors: { hue: expect.any(String) } })],
    ["saveTopicAction: ohne Namen", () => saveTopicAction(initialFormState, form({ id: "", name: "  ", description: "", hue: "120", position: "" })), expect.objectContaining({ ok: false, errors: { name: expect.any(String) } })],
    ["saveTopicAction: Kennung mit Sonderzeichen", () => saveTopicAction(initialFormState, form({ id: "x' OR 1=1", name: "Farbenlehre", description: "", hue: "120", position: "" })), expect.objectContaining({ ok: false, message: INVALID.error })],
    ["saveTopicAction: Position ist keine Zahl", () => saveTopicAction(initialFormState, form({ id: "", name: "Farbenlehre", description: "", hue: "120", position: "vorn" })), expect.objectContaining({ ok: false, errors: { position: expect.any(String) } })],
  ];

  for (const [name, run, expected] of invalidCases) {
    it(name, async () => {
      asMember(chefin.id);
      expect(await withoutTrace(run)).toEqual(expected);
    });
  }

  it("Gegenprobe: mit Rechten wirken dieselben Aufrufe", async () => {
    const target = makeUser("stoerer");
    const targetSession = makeSession(target.id);
    const { revalidated } = asMember(chefin.id);
    expect(await suspendAccountAction(target.id)).toEqual({ ok: true, message: "Das Konto ist gesperrt. Seine Beiträge sind nicht mehr öffentlich zu sehen." });
    expect(db.select().from(schema.users).where(eq(schema.users.id, target.id)).get()!.status).toBe("suspended");
    expect(db.select().from(schema.sessions).where(eq(schema.sessions.id, targetSession.id)).get()).toBeUndefined();
    expect(await reinstateAccountAction(target.id)).toMatchObject({ ok: true });
    expect(revalidated).toEqual(["/admin", "/admin"]);

    expect(await saveTopicAction(initialFormState, topicForm())).toEqual({ ok: true, message: "Das Thema „Neues Thema“ ist angelegt." });
    const created = db.select().from(schema.topics).where(eq(schema.topics.name, "Neues Thema")).get()!;
    expect(await deleteTopicAction(created.id)).toEqual({ ok: true, message: "Das Thema ist entfernt." });

    expect(await unhidePostAction(annaHidden)).toEqual({ ok: true, message: "Der Beitrag ist wieder für alle sichtbar." });
    must(hidePost(annaHidden, "Zum Test wieder ausgeblendet."));
    asMember(anna.id);
    expect(await setEssayFeaturedAction(annaEssay, true)).toEqual({ ok: false, error: "Das darf nur die Moderation." });
    asMember(chefin.id);
    expect(await setEssayFeaturedAction(annaEssay, "ja" as never)).toMatchObject({ ok: false });
    expect(await setEssayFeaturedAction(annaEssay, true)).toEqual({ ok: true, featured: true });
    expect(await setEssayFeaturedAction(annaEssay, false)).toEqual({ ok: true, featured: false });
  });
});

/* ─────────────────────────────── Gegenprobe ─────────────────────────────── */

describe("Gegenprobe: wem es gehört, dem gelingen dieselben Aufrufe", () => {
  it("Anna speichert, veröffentlicht und nimmt ihren Essay zurück; ihren KI-Entwurf gibt sie frei", async () => {
    const { revalidated } = asMember(anna.id);
    const saved = await saveEssayDraftAction(annaDraft, draftInput(annaDraft, anna.id, "Annas Entwurf, zweite Fassung"));
    expect(saved).toMatchObject({ ok: true });
    expect(await publishEssayAction(annaDraft, revisionOf(annaDraft, anna.id))).toMatchObject({ ok: true });
    expect(await unpublishEssayAction(annaDraft)).toEqual({ ok: true });
    expect(await discardEssayChangesAction(annaEssay)).toMatchObject({ ok: true, state: expect.objectContaining({ title: "Annas Essay" }) });
    expect(revalidated).toEqual(["/", "/"]);

    const approved = must(await approveAgentDraftAction(annaAgentDraft));
    expect(approved.href).toBe(`/t/${approved.postId}`);
    expect(getThread(bertReply, null)!.replies.map((reply) => reply.id)).toContain(approved.postId);
    // Ein zweites Mal geht es nicht.
    expect(await approveAgentDraftAction(annaAgentDraft)).toEqual({ ok: false, error: "Diesen Entwurf hast du schon freigegeben." });
    expect(await discardAgentDraftAction(annaAgentDraft)).toMatchObject({ ok: false });
  });

  it("Teilen: mit dem eigenen Konto im Formular geht es durch – und dieselbe Anfrage ein zweites Mal bekommt dieselbe Antwort, ohne zweiten Beitrag", async () => {
    const { revalidated } = asMember(bert.id);
    const share = () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Ein Gedanke, dessen Antwort unterwegs verloren ging.", viewerId: bert.id }));
    const first = await share();
    expect(first).toEqual({ ok: true, postId: expect.any(String), href: expect.stringMatching(/^\/t\/[a-z0-9]+$/) });
    // Die Antwort kam nie an, der Browser schickt dasselbe noch einmal.
    expect(await share()).toEqual(first);
    expect(revalidated).toEqual(["/", "/"]);
    expect(db.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.body, "Ein Gedanke, dessen Antwort unterwegs verloren ging.")).all()).toEqual([{ id: first.postId }]);
    // Eine Antwort: einmal im Gespräch, eine Mitteilung an Anna.
    const before = db.select().from(schema.notifications).where(eq(schema.notifications.userId, anna.id)).all().length;
    const reply = () => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Eine Antwort, zweimal abgeschickt.", replyToId: annaPost, viewerId: bert.id }));
    const answered = await reply();
    expect(answered).toMatchObject({ ok: true });
    expect(await reply()).toEqual(answered);
    expect(getThread(annaPost, null)!.replies.filter((entry) => entry.body === "Eine Antwort, zweimal abgeschickt.")).toHaveLength(1);
    expect(db.select().from(schema.notifications).where(eq(schema.notifications.userId, anna.id)).all()).toHaveLength(before + 1);
  });

  it("Bert gibt Resonanz, sammelt, folgt, meldet – und löscht nur seine eigene Antwort", async () => {
    const own = thinkle(bert, "Eine Antwort, die Bert gleich wieder löscht.", annaPost);
    asMember(bert.id);
    expect(await setResonanceAction(annaPost, true)).toEqual({ ok: true, resonated: true, count: 1 });
    expect(await setBookmarkAction(annaPost, true)).toEqual({ ok: true, bookmarked: true });
    expect(await setFollowAction(anna.id, true)).toMatchObject({ ok: true, following: true });
    expect(await setTopicFollowAction(topicId, true)).toEqual({ ok: true, following: true });
    expect(await reportAction(initialFormState, form({ targetType: "user", targetId: anna.id, reason: "sonstiges", details: "Zum Test gemeldet." }))).toEqual({ ok: true, message: "Danke. Deine Meldung ist bei der Moderation angekommen." });
    expect(await deletePostAction(own)).toEqual({ ok: true });
    expect(db.select().from(schema.posts).where(eq(schema.posts.id, own)).get()).toBeUndefined();
    expect(await setResonanceAction(annaPost, false)).toEqual({ ok: true, resonated: false, count: 0 });
    expect(await setBookmarkAction(annaPost, false)).toEqual({ ok: true, bookmarked: false });
    expect(await setFollowAction(anna.id, false)).toMatchObject({ ok: true, following: false });
  });

  it("die Moderation darf jeden Beitrag löschen", async () => {
    const doomed = thinkle(bert, "Diese Thinkle löscht die Moderation.");
    asMember(anna.id);
    expect(await deletePostAction(doomed)).toMatchObject({ ok: false });
    asMember(chefin.id);
    expect(await deletePostAction(doomed)).toEqual({ ok: true });
  });

  it("Sitzungen: Anna meldet ein anderes Gerät ab, alle anderen, und zuletzt das eigene", async () => {
    const other = makeSession(anna.id);
    const { sessionId } = asMember(anna.id);
    expect(await revokeSessionAction(other.id)).toEqual({ ok: true });
    expect(db.select().from(schema.sessions).where(eq(schema.sessions.id, other.id)).get()).toBeUndefined();
    expect(await revokeOtherSessionsAction()).toEqual({ ok: true });
    expect(db.select({ id: schema.sessions.id }).from(schema.sessions).where(eq(schema.sessions.userId, anna.id)).all()).toEqual([{ id: sessionId }]);
    expect(await redirectOf(() => revokeSessionAction(sessionId))).toBe("/");
    expect(db.select().from(schema.sessions).where(eq(schema.sessions.userId, anna.id)).all()).toEqual([]);
    annaOtherSession = makeSession(anna.id).id;
  });

  it("Abmelden: der Eintrag des Kontos unter „online“ ist sofort weg – der eines Gastes bleibt", async () => {
    const now = Date.now();
    db.insert(schema.presence).values([
      { key: `u:${bert.id}`, userId: bert.id, postId: null, lastSeen: now },
      { key: "g:abschiedstest", userId: null, postId: null, lastSeen: now },
    ]).run();
    asMember(bert.id);
    expect(await redirectOf(() => logoutAction())).toBe("/");
    expect(db.select({ key: schema.presence.key }).from(schema.presence).where(eq(schema.presence.userId, bert.id)).all()).toEqual([]);
    expect(db.select({ key: schema.presence.key }).from(schema.presence).where(eq(schema.presence.key, "g:abschiedstest")).all()).toEqual([{ key: "g:abschiedstest" }]);
    db.delete(schema.presence).where(eq(schema.presence.key, "g:abschiedstest")).run();
  });

  it("Profilbild: ein echtes Bild wird gespeichert und wieder entfernt", async () => {
    asMember(bert.id);
    expect(await setAvatarAction(initialFormState, form({ avatar: PNG }))).toEqual({ ok: true, message: "Dein Profilbild ist gespeichert." });
    expect(db.select({ mime: schema.userAvatars.mime }).from(schema.userAvatars).where(eq(schema.userAvatars.userId, bert.id)).get()).toEqual({ mime: "image/png" });
    expect(await removeAvatarAction()).toEqual({ ok: true });
    expect(db.select().from(schema.userAvatars).where(eq(schema.userAvatars.userId, bert.id)).get()).toBeUndefined();
  });
});

/* ─────────────────────────────── Grenzen für Versuche ─────────────────────────────── */

describe("Grenzen je Action: der Versuch nach dem letzten erlaubten wird abgelehnt, nach dem Fenster geht es weiter", () => {
  const MINUTE = 60_000;
  /** Hält die Uhr an: `Date.now()` steht, bis der Test sie weiterstellt. Zeitgeber laufen normal. */
  function freezeClock(): { advance(ms: number): void } {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    return { advance: (ms) => vi.setSystemTime(Date.now() + ms) };
  }

  it("Thinkles: 30 in zehn Minuten, die 31. nicht – Antworten, Essays und KI-Freigaben zählen mit", async () => {
    const clock = freezeClock();
    const writer = makeUser("vielschreiber");
    asMember(writer.id);
    const share = (index: number) => createThinkleAction(initialThinkleFormState, form({ kind: "text", body: `Gedanke Nummer ${index} in kurzer Zeit.` }));
    expect(RATE.postPerUser).toEqual({ limit: 30, windowMs: 10 * MINUTE });
    for (let index = 1; index <= 30; index += 1) expect(await share(index)).toMatchObject({ ok: true });
    expect(await share(31)).toEqual({ ok: false, message: "Du teilst gerade sehr viel auf einmal. Versuch es in 10 Minuten noch einmal.", values: { body: "Gedanke Nummer 31 in kurzer Zeit." } });
    // Derselbe Zähler: neuer Essay, Veröffentlichen, Freigabe eines KI-Entwurfs.
    expect(await startEssayAction(initialFormState, form({}))).toMatchObject({ ok: false, message: expect.stringContaining("viele neue Entwürfe") });
    expect(await publishEssayAction(annaDraft)).toMatchObject({ ok: false, code: "rate" });
    expect(await approveAgentDraftAction(annaAgentDraft)).toMatchObject({ ok: false, error: expect.stringContaining("sehr viel auf einmal") });
    expect(db.select().from(schema.posts).where(eq(schema.posts.authorId, writer.id)).all()).toHaveLength(30);
    // Die Grenze gilt je Mitglied …
    asMember(bert.id);
    expect(await share(1)).toMatchObject({ ok: true });
    // … und endet mit dem Fenster.
    clock.advance(10 * MINUTE - 1);
    asMember(writer.id);
    expect(await share(32)).toMatchObject({ ok: false, message: "Du teilst gerade sehr viel auf einmal. Versuch es in einer Sekunde noch einmal." });
    clock.advance(1);
    expect(await share(33)).toMatchObject({ ok: true });
  });

  it("Meldungen: zehn je Stunde, die elfte nicht – auch nicht, wenn sie berechtigt wäre", async () => {
    const clock = freezeClock();
    const reporter = makeUser("melder");
    const targets = Array.from({ length: 12 }, (_, index) => thinkle(anna, `Meldbare Thinkle Nummer ${index}.`));
    asMember(reporter.id);
    const report = (postId: string) => reportAction(initialFormState, form({ targetType: "post", targetId: postId, reason: "spam" }));
    expect(RATE.reportPerUser).toEqual({ limit: 10, windowMs: 60 * MINUTE });
    for (const postId of targets.slice(0, 10)) expect(await report(postId)).toMatchObject({ ok: true });
    expect(await report(targets[10]!)).toEqual({ ok: false, message: "Du hast in kurzer Zeit viel gemeldet. Versuch es in 60 Minuten noch einmal.", values: { reason: "spam", details: "" } });
    expect(db.select().from(schema.reports).where(eq(schema.reports.reporterId, reporter.id)).all()).toHaveLength(10);
    clock.advance(60 * MINUTE);
    expect(await report(targets[10]!)).toMatchObject({ ok: true });
  });

  it("Folgen: 120 in zehn Minuten – Köpfe und Themen zusammen", async () => {
    freezeClock();
    const fan = makeUser("fan");
    asMember(fan.id);
    expect(RATE.followPerUser.limit).toBe(120);
    for (let index = 0; index < 60; index += 1) {
      expect(await setFollowAction(anna.id, index % 2 === 0)).toMatchObject({ ok: true });
      expect(await setTopicFollowAction(topicId, index % 2 === 0)).toMatchObject({ ok: true });
    }
    const refused = { ok: false, error: "Das war sehr schnell hintereinander. Versuch es in 10 Minuten noch einmal." };
    expect(await setFollowAction(anna.id, true)).toEqual(refused);
    expect(await setTopicFollowAction(topicId, true)).toEqual(refused);
    expect(db.select().from(schema.follows).where(eq(schema.follows.followerId, fan.id)).all()).toEqual([]);
  });

  it("Resonanz und Bibliothek: 240 in zehn Minuten, zusammen gezählt", async () => {
    freezeClock();
    const reader = makeUser("leserin");
    asMember(reader.id);
    expect(RATE.reactionPerUser.limit).toBe(240);
    for (let index = 0; index < 120; index += 1) {
      expect(await setResonanceAction(annaPost, index % 2 === 0)).toMatchObject({ ok: true });
      expect(await setBookmarkAction(annaPost, index % 2 === 0)).toMatchObject({ ok: true });
    }
    const refused = { ok: false, error: "Das war sehr schnell hintereinander. Versuch es in 10 Minuten noch einmal." };
    expect(await setResonanceAction(annaPost, true)).toEqual(refused);
    expect(await setBookmarkAction(annaPost, true)).toEqual(refused);
  });

  it("Essay speichern: 400 in zehn Minuten – genug für das automatische Speichern, nicht für mehr", async () => {
    freezeClock();
    const essayist = makeUser("essayistin");
    const essayId = must(createEssayDraft(essayist.id)).id;
    asMember(essayist.id);
    expect(RATE.essaySavePerUser.limit).toBe(400);
    // Ungültige Eingaben werden vor der Grenze abgelehnt und zählen nicht; alles andere zählt.
    const input = { title: "Immer derselbe Stand", subtitle: "", doc: essayJson("Stand"), topicIds: [], revision: 0 };
    expect(await saveEssayDraftAction(essayId, { ...input, revision: -1 })).toMatchObject({ ok: false, code: "invalid" });
    for (let index = 0; index < 400; index += 1) {
      const saved = await saveEssayDraftAction(essayId, input);
      if (!saved.ok) throw new Error(`Speichern ${index + 1} abgelehnt: ${saved.error}`);
    }
    expect(await saveEssayDraftAction(essayId, input)).toEqual({ ok: false, code: "rate", error: "Es wurde sehr oft gespeichert. Der nächste Versuch klappt in 10 Minuten." });
  });

  it("Nachladen: 120 Seiten je Minute und Gerät – für alle Listen zusammen", async () => {
    freezeClock();
    asGuest({ client: "203.0.113.40" });
    expect(RATE.searchPerClient).toEqual({ limit: 120, windowMs: MINUTE });
    for (let index = 0; index < 120; index += 1) expect((await loadStreamPage("neu", "beliebig")).ok).toBe(true);
    const refused = { ok: false, error: "Das war sehr schnell hintereinander. Versuch es in 60 Sekunden noch einmal." };
    expect(await loadStreamPage("neu", "beliebig")).toEqual(refused);
    expect(await loadAuthorPage(anna.id, "thinkles", "beliebig")).toEqual(refused);
    expect(await loadTopicPage(topicId, "neu", "beliebig")).toEqual(refused);
    expect(await loadRepliesPage(annaPost, false, "beliebig")).toEqual(refused);
    expect(await stillPublicPosts([annaPost])).toEqual(refused);
    // Ein anderes Gerät ist nicht betroffen.
    asGuest({ client: "203.0.113.41" });
    expect((await loadStreamPage("neu", "beliebig")).ok).toBe(true);
  });

  it("Themenvorschläge: 120 je Minute, danach schweigt die Action", async () => {
    freezeClock();
    asMember(bert.id);
    for (let index = 0; index < 120; index += 1) expect(await suggestTopicsAction("Technik")).not.toBeNull();
    expect(await suggestTopicsAction("Technik")).toBeNull();
  });

  it("Benutzernamen prüfen: 60 je Minute und Gerät, danach keine Auskunft mehr", async () => {
    freezeClock();
    asGuest({ client: "203.0.113.42" });
    expect(RATE.usernameCheckPerClient.limit).toBe(60);
    for (let index = 0; index < 30; index += 1) {
      expect(await checkUsernameAction("anna")).toMatchObject({ available: false, message: "Dieser Benutzername ist schon vergeben." });
      expect(await suggestUsernameAction("Anna")).not.toBe("");
    }
    expect(await checkUsernameAction("anna")).toEqual({ available: false, message: "" });
    expect(await checkUsernameAction("noch_frei")).toEqual({ available: false, message: "" });
    expect(await suggestUsernameAction("Anna")).toBe("");
  });

  it("Anmelden: acht Fehlversuche für ein Konto von einem Gerät, der neunte wird nicht mehr geprüft", async () => {
    freezeClock();
    const wrong = () => loginAction(initialFormState, form({ identifier: "bert", password: "ganz-sicher-falsch" }));
    asGuest({ client: "203.0.113.43" });
    expect(RATE.loginPerAccountAndClient).toEqual({ limit: 8, windowMs: 15 * MINUTE });
    for (let attempt = 0; attempt < 8; attempt += 1) expect((await wrong()).message).toContain("Die Zugangsdaten stimmen nicht.");
    // Auch das richtige Passwort hilft diesem Gerät jetzt nicht – und niemand ist angemeldet.
    const { written } = asGuest({ client: "203.0.113.43" });
    expect(await loginAction(initialFormState, form({ identifier: "bert", password: PASSWORD.bert }))).toEqual({
      ok: false,
      message: "Zu viele Versuche. Bitte versuch es in 15 Minuten noch einmal.",
      values: { identifier: "bert" },
    });
    expect(written).toEqual([]);
    // Bert selbst, von seinem Gerät, kommt hinein.
    const own = asGuest({ client: "203.0.113.44" });
    expect(await redirectOf(() => loginAction(initialFormState, form({ identifier: "bert", password: PASSWORD.bert, weiter: "/bibliothek" })))).toBe("/bibliothek");
    expect(own.written.map((cookie) => cookie.name)).toEqual(["sid"]);
    db.update(schema.users).set({ passwordHash: quickPasswordHash(PASSWORD.bert) }).where(eq(schema.users.id, bert.id)).run();
  });

  it("Anmelden: nach acht Fehlversuchen über den Benutzernamen antwortet jede E-Mail-Adresse mit denselben Worten", async () => {
    freezeClock();
    const target = makeUser("pseudonym", { passwordHash: quickPasswordHash("ein-langes-passwort") });
    makeUser("nachbarin", { passwordHash: quickPasswordHash("ein-langes-passwort") });
    asGuest({ client: "203.0.113.48" });
    const attempt = (identifier: string, password = "ganz-sicher-falsch") => loginAction(initialFormState, form({ identifier, password }));
    for (let index = 0; index < 8; index += 1) expect((await attempt("pseudonym")).message).toContain("Die Zugangsdaten stimmen nicht.");
    expect((await attempt("pseudonym")).message).toBe("Zu viele Versuche. Bitte versuch es in 15 Minuten noch einmal.");
    // Wer jetzt Adressen durchprobiert, erfährt nicht, welche zu „pseudonym“ gehört – auch nicht mit dem richtigen Passwort.
    const { written } = asGuest({ client: "203.0.113.48" });
    const own = await attempt("pseudonym@example.org", "ein-langes-passwort");
    const other = await attempt("nachbarin@example.org");
    const none = await attempt("niemand@example.org");
    expect(own).toEqual({ ok: false, message: "Die Zugangsdaten stimmen nicht. Bitte prüf E-Mail-Adresse oder Benutzername und Passwort.", values: { identifier: "pseudonym@example.org" } });
    expect(other.message).toBe(own.message);
    expect(none.message).toBe(own.message);
    expect(written).toEqual([]);
    expect(db.select().from(schema.sessions).where(eq(schema.sessions.userId, target.id)).all()).toEqual([]);
  });

  it("Anmelden: 20 Versuche je Gerät über alle Konten", async () => {
    freezeClock();
    // Drei Konten, damit keines für sich an seine Grenze von acht Fehlversuchen kommt.
    const names = ["tuer_eins", "tuer_zwei", "tuer_drei"];
    for (const name of names) makeUser(name, { passwordHash: quickPasswordHash("ein-langes-passwort") });
    asGuest({ client: "203.0.113.45" });
    expect(RATE.loginPerClient.limit).toBe(20);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      expect((await loginAction(initialFormState, form({ identifier: names[attempt % 3]!, password: "ganz-sicher-falsch" }))).message).toContain("Die Zugangsdaten stimmen nicht.");
    }
    expect((await loginAction(initialFormState, form({ identifier: "bert", password: PASSWORD.bert }))).message).toBe("Zu viele Versuche. Bitte versuch es in 15 Minuten noch einmal.");
  });

  it("Konto erstellen: fünf je Stunde und Gerät, das sechste nicht", async () => {
    const clock = freezeClock();
    const register = (index: number) =>
      registerAction(initialFormState, form({ displayName: `Neu ${index}`, username: `neuling_${index}`, email: `neuling_${index}@example.org`, password: "ein-langes-passwort-für-neue", consent: "on" }));
    expect(RATE.registerPerClient).toEqual({ limit: 5, windowMs: 60 * MINUTE });
    for (let index = 1; index <= 5; index += 1) {
      const { written } = asGuest({ client: "203.0.113.46" });
      expect(await redirectOf(() => register(index))).toBe("/willkommen");
      expect(written.map((cookie) => cookie.name)).toEqual(["sid"]);
    }
    const { written } = asGuest({ client: "203.0.113.46" });
    expect(await register(6)).toMatchObject({ ok: false, message: "Zu viele Versuche. Bitte versuch es in 60 Minuten noch einmal." });
    expect(written).toEqual([]);
    expect(db.select().from(schema.users).where(eq(schema.users.username, "neuling_6")).get()).toBeUndefined();
    // Ungültige Eingaben verbrauchen die Grenze nicht – und ein anderes Gerät hat seine eigene.
    asGuest({ client: "203.0.113.47" });
    expect(await redirectOf(() => register(6))).toBe("/willkommen");
    clock.advance(60 * MINUTE);
    asGuest({ client: "203.0.113.46" });
    expect(await redirectOf(() => register(7))).toBe("/willkommen");
  });

  it("„Passwort vergessen“: die Antwort bleibt Wort für Wort dieselbe, wenn die Grenze für ein Konto erreicht ist", async () => {
    freezeClock();
    const forgetful = makeUser("vergesslich", { passwordHash: quickPasswordHash("ein-langes-passwort") });
    const request = (email: string, client: string) => {
      asGuest({ client });
      return requestPasswordResetAction(initialFormState, form({ email }));
    };
    const tokens = () => db.select({ id: schema.authTokens.id, hash: schema.authTokens.tokenHash }).from(schema.authTokens).where(eq(schema.authTokens.userId, forgetful.id)).all();
    expect(RATE.passwordResetPerAccount).toEqual({ limit: 3, windowMs: 60 * MINUTE });

    // Drei Anfragen von drei Geräten: jedes Mal ein neuer Link.
    const answers = [];
    for (let attempt = 1; attempt <= 3; attempt += 1) answers.push(await request("vergesslich@example.org", `203.0.113.${50 + attempt}`));
    const third = tokens();
    const thirdMail = lastMailFor("vergesslich@example.org");
    expect(third).toHaveLength(1);

    // Die vierte und fünfte – von wieder anderen Geräten – bekommen dieselbe Antwort, aber es entsteht kein neuer Link und keine E-Mail.
    const fourth = await request("vergesslich@example.org", "203.0.113.54");
    const fifth = await request("Vergesslich@Example.org ", "203.0.113.55");
    for (const answer of [...answers, fourth, fifth]) {
      expect({ ok: answer.ok, message: answer.message, errors: answer.errors }).toEqual({
        ok: true,
        message: "Wenn es zu dieser Adresse ein Konto gibt, ist eine E-Mail mit einem Link unterwegs. Er gilt 60 Minuten.",
        errors: undefined,
      });
    }
    expect(tokens()).toEqual(third);
    expect(lastMailFor("vergesslich@example.org")).toEqual(thirdMail);

    // Für eine Adresse ohne Konto sieht es genauso aus: vor und nach der Grenze.
    const unknown = [];
    for (let attempt = 1; attempt <= 5; attempt += 1) unknown.push(await request("niemand@example.org", `203.0.113.${60 + attempt}`));
    for (const answer of unknown) expect({ ok: answer.ok, message: answer.message }).toEqual({ ok: fourth.ok, message: fourth.message });
  });

  it("„Passwort vergessen“: fünf Anfragen je Stunde und Gerät – die Meldung danach hängt nicht vom Konto ab", async () => {
    freezeClock();
    makeUser("vergesslich2", { passwordHash: quickPasswordHash("ein-langes-passwort") });
    asGuest({ client: "203.0.113.70" });
    expect(RATE.passwordResetPerClient).toEqual({ limit: 5, windowMs: 60 * MINUTE });
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(await requestPasswordResetAction(initialFormState, form({ email: `adresse_${attempt}@example.org` }))).toMatchObject({ ok: true });
    }
    const known = await requestPasswordResetAction(initialFormState, form({ email: "vergesslich2@example.org" }));
    const unknown = await requestPasswordResetAction(initialFormState, form({ email: "niemand@example.org" }));
    expect(known).toEqual({ ok: false, message: "Zu viele Versuche. Bitte versuch es in 60 Minuten noch einmal.", values: { email: "vergesslich2@example.org" } });
    expect({ ...unknown, values: undefined }).toEqual({ ...known, values: undefined });
    // Das Einlösen eines Links zählt am selben Zähler: auch das ist für dieses Gerät vorbei.
    expect(await resetPasswordAction(initialFormState, form({ token: "erfunden".repeat(5), password: "ein-ganz-neues-passwort" }))).toEqual({ ok: false, message: "Zu viele Versuche. Bitte versuch es in 60 Minuten noch einmal." });
  });

  it("Bestätigungslink erneut senden: dreimal je Stunde und Konto", async () => {
    freezeClock();
    const pending = makeUser("wartet");
    asMember(pending.id);
    expect(RATE.verifyMailPerAccount.limit).toBe(3);
    for (let attempt = 1; attempt <= 3; attempt += 1) expect(await resendVerificationAction()).toMatchObject({ ok: true, message: "Die E-Mail mit dem Bestätigungslink ist unterwegs." });
    expect(await resendVerificationAction()).toEqual({ ok: false, message: "Zu viele Versuche. Bitte versuch es in 60 Minuten noch einmal." });
  });

  it("Passwort ändern und Konto löschen: acht Versuche in 15 Minuten, zusammen gezählt – dann hilft auch das richtige Passwort nicht", async () => {
    freezeClock();
    const careful = makeUser("vorsichtig", { passwordHash: quickPasswordHash("ein-langes-passwort") });
    asMember(careful.id);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect(await changePasswordAction(initialFormState, form({ current: "ganz-sicher-falsch", password: "ein-ganz-neues-passwort" }))).toEqual({ ok: false, errors: { current: "Das aktuelle Passwort stimmt nicht." } });
      expect(await deleteAccountAction(initialFormState, form({ password: "ganz-sicher-falsch" }))).toEqual({ ok: false, errors: { password: "Das Passwort stimmt nicht." } });
    }
    const refused = { ok: false, message: "Zu viele Versuche. Bitte versuch es in 15 Minuten noch einmal." };
    expect(await deleteAccountAction(initialFormState, form({ password: "ein-langes-passwort" }))).toEqual(refused);
    expect(await changePasswordAction(initialFormState, form({ current: "ein-langes-passwort", password: "ein-ganz-neues-passwort" }))).toEqual(refused);
    expect(db.select().from(schema.users).where(eq(schema.users.id, careful.id)).get()).toBeDefined();
  });

  it("Profilbild: 20 in zehn Minuten", async () => {
    freezeClock();
    const vain = makeUser("eitel");
    asMember(vain.id);
    for (let attempt = 0; attempt < 20; attempt += 1) expect(await setAvatarAction(initialFormState, form({ avatar: PNG }))).toMatchObject({ ok: true });
    expect(await setAvatarAction(initialFormState, form({ avatar: PNG }))).toEqual({ ok: false, message: "Das waren viele Bilder in kurzer Zeit. Versuch es in 10 Minuten noch einmal." });
  });

  it("KI-Agenten: zehn Anfragen in zehn Minuten, auch abgelehnte zählen; Nachfragen 240 je Minute", async () => {
    freezeClock();
    const curious = makeUser("neugierig");
    asMember(curious.id);
    expect(RATE.agentRequestPerUser).toEqual({ limit: 10, windowMs: 10 * MINUTE });
    // Ungültige Eingaben fallen vor dem Zähler heraus; Anfragen zu einem unbekannten Beitrag zählen mit.
    expect(await requestAgentDraftAction(annaPost, "dichter")).toMatchObject({ ok: false });
    for (let attempt = 0; attempt < 10; attempt += 1) expect(await requestAgentDraftAction("gibtesnicht", "rueckfrage")).toEqual({ ok: false, error: "Diesen Beitrag gibt es nicht mehr, oder er ist nicht öffentlich." });
    const refused = { ok: false, error: "Du holst gerade sehr oft einen KI-Agenten dazu. Versuch es in 10 Minuten noch einmal." };
    expect(await requestAgentDraftAction(annaPost, "rueckfrage")).toEqual(refused);
    expect(await regenerateAgentDraftAction(annaAgentDraft)).toEqual(refused);
    expect(db.select().from(schema.agentDrafts).where(eq(schema.agentDrafts.requestedBy, curious.id)).all()).toEqual([]);

    for (let poll = 0; poll < 240; poll += 1) expect(await getAgentDraftAction(annaPost)).toEqual({ ok: true, draft: null });
    expect(await getAgentDraftAction(annaPost)).toEqual({ ok: false, error: "Das waren sehr viele Nachfragen. Versuch es in 60 Sekunden noch einmal." });
  });
});

/* ─────────────────────────────── Konto löschen ─────────────────────────────── */

describe("Konto löschen: es bleibt nichts zurück – und was anderen gehört, bleibt stehen", () => {
  const password = "dorians-langes-passwort";

  function mediaFiles(): string[] {
    return readdirSync(mediaDir()).sort();
  }

  /** Eine Aufnahme mit Datei (und Standbild) auf der Platte, wie nach dem Verarbeiten. */
  function recording(ownerId: string, kind: "audio" | "video"): { id: string; files: string[] } {
    const id = makeMedia(ownerId, kind);
    const storageKey = `${id}.${kind === "audio" ? "m4a" : "mp4"}`;
    const posterKey = kind === "video" ? `${id}p.jpg` : null;
    db.update(schema.media).set({ storageKey, posterKey }).where(eq(schema.media.id, id)).run();
    const files = [storageKey, ...(posterKey ? [posterKey] : [])];
    for (const file of files) writeFileSync(path.join(mediaDir(), file), "inhalt");
    return { id, files };
  }

  function searchHits(term: string): string[] {
    return (getSqlite().prepare("SELECT post_id FROM posts_fts WHERE posts_fts MATCH ?").all(term) as Array<{ post_id: string }>).map((row) => row.post_id);
  }

  it("Beiträge, Essays, Aufnahmen samt Dateien, Resonanz, Meldungen, Sitzungen, Links: alles geht; fremde Antworten bleiben", async () => {
    const dorian = makeUser("dorian", { passwordHash: quickPasswordHash(password) });
    const other = makeUser("zeugin");
    const before = databaseSnapshot();
    const foreignFile = recording(other.id, "audio");
    const foreignAudio = must(createThinkle({ authorId: other.id, kind: "audio", body: "Die Aufnahme der Zeugin bleibt.", mediaId: foreignFile.id })).id;

    // Was Dorian hinterlässt: Thinkles (Text, Ton, Bild), eine nie geteilte Aufnahme, Essays, Profilbild …
    const audio = recording(dorian.id, "audio");
    const video = recording(dorian.id, "video");
    const unshared = recording(dorian.id, "audio");
    const text = thinkle(dorian, "Dorianmarke: ein Gedanke, den die Suche findet.");
    const spoken = must(createThinkle({ authorId: dorian.id, kind: "audio", body: "Dorianmarke gesprochen.", mediaId: audio.id })).id;
    const filmed = must(createThinkle({ authorId: dorian.id, kind: "video", body: "Dorianmarke gefilmt.", mediaId: video.id })).id;
    const essay = must(createEssayDraft(dorian.id)).id;
    must(saveEssayDraft(essay, dorian.id, { title: "Dorianmarke als Essay", subtitle: "", doc: essayJson("Dorianmarke"), topicIds: [topicId], revision: revisionOf(essay, dorian.id) }));
    must(publishEssay(essay, dorian.id));
    const draft = must(createEssayDraft(dorian.id)).id;
    must(saveEssayDraft(draft, dorian.id, { title: "Dorians Entwurf", subtitle: "", doc: essayJson("Entwurfsmarke"), topicIds: [], revision: revisionOf(draft, dorian.id) }));
    db.insert(schema.userAvatars).values({ userId: dorian.id, mime: "image/png", bytes: Buffer.from("89504e47", "hex"), updatedAt: 1 }).run();

    // … Beziehungen in beide Richtungen …
    const foreignPost = thinkle(other, "Zeugenmarke: ein Gedanke der Zeugin.");
    const ownReply = thinkle(dorian, "Dorianmarke als Antwort bei der Zeugin.", foreignPost);
    const foreignReply = thinkle(other, "Zeugenmarke: Antwort auf Dorian, die stehen bleibt.", text);
    const foreignNested = thinkle(other, "Zeugenmarke: Antwort auf die Antwort.", foreignReply);
    must(setResonance(dorian.id, foreignPost, true));
    must(setResonance(other.id, text, true));
    must(setBookmark(dorian.id, foreignPost, true));
    must(setBookmark(other.id, essay, true));
    must(setFollow(dorian.id, other.id, true));
    must(setFollow(other.id, dorian.id, true));
    must(setTopicFollow(dorian.id, topicId, true));

    // … Meldungen von ihm, über ihn und über seine Beiträge; KI-Entwürfe und Empfehlungen …
    const reportByDorian = must(createReport({ reporterId: dorian.id, targetType: "post", targetId: foreignPost, reason: "spam" })).id;
    const reportAboutPost = must(createReport({ reporterId: other.id, targetType: "post", targetId: text, reason: "spam" })).id;
    const reportAboutAccount = must(createReport({ reporterId: other.id, targetType: "user", targetId: dorian.id, reason: "beleidigung" })).id;
    const review = must(requestModerationReview({ postId: text, reportId: reportAboutPost, trigger: "report" }, { start: false })).id;
    must(await runModerationReview(review));
    const ownAgentDraft = must(requestAgentDraft({ postId: foreignPost, role: "rueckfrage", userId: dorian.id }, { start: false })).draft.id;
    must(await runAgentDraft(ownAgentDraft));
    const foreignAgentDraft = must(requestAgentDraft({ postId: text, role: "gegenrede", userId: other.id }, { start: false })).draft.id;
    must(await runAgentDraft(foreignAgentDraft));

    // … Sitzungen auf zwei Geräten, offene Links, Anwesenheit.
    makeSession(dorian.id);
    createAuthToken(dorian.id, "verify_email");
    createAuthToken(dorian.id, "reset_password");
    db.insert(schema.presence).values({ key: `u:${dorian.id}`, userId: dorian.id, postId: null, lastSeen: Date.now() }).run();

    expect(searchHits("Dorianmarke").sort()).toEqual([essay, filmed, ownReply, spoken, text].sort());
    expect(mediaFiles()).toEqual([...audio.files, ...video.files, ...unshared.files, ...foreignFile.files].sort());
    const tables = Object.keys(rowsMentioning(dorian.id));
    expect(tables).toEqual(expect.arrayContaining(["users", "user_avatars", "sessions", "auth_tokens", "media", "posts", "resonances", "bookmarks", "follows", "topic_follows", "agent_drafts", "ai_usage", "reports", "notifications", "presence"]));

    // Löschen – über die Action, mit dem Passwort, aus Dorians Sitzung.
    const { written, revalidated } = asMember(dorian.id);
    expect(await redirectOf(() => deleteAccountAction(initialFormState, form({ password })))).toBe("/?konto=geloescht");
    expect(written).toEqual([expect.objectContaining({ name: "sid", value: "", options: expect.objectContaining({ maxAge: 0 }) })]);
    expect(revalidated).toEqual(["/"]);

    // Keine Zeile in irgendeiner Tabelle nennt das Konto noch.
    expect(rowsMentioning(dorian.id)).toEqual({});
    // Seine Beiträge sind fort – mit allem, was an ihnen hing.
    const after = databaseSnapshot();
    for (const postId of [text, spoken, filmed, essay, draft, ownReply]) {
      expect(rowsMentioning(postId), `Beitrag ${postId}`).toEqual({});
    }
    for (const id of [audio.id, video.id, unshared.id, review, ownAgentDraft, foreignAgentDraft, reportAboutPost, reportAboutAccount]) {
      expect(rowsMentioning(id), `Zeile ${id}`).toEqual({});
    }
    expect(searchHits("Dorianmarke")).toEqual([]);
    expect(searchHits("Entwurfsmarke")).toEqual([]);
    // Die Dateien seiner Aufnahmen liegen nicht mehr im Datenordner; die der Zeugin schon.
    expect(mediaFiles()).toEqual(foreignFile.files);
    for (const file of [...audio.files, ...video.files, ...unshared.files]) expect(existsSync(path.join(mediaDir(), file))).toBe(false);

    // Was der Zeugin gehört, steht noch: ihre Beiträge, auch die Antworten auf Dorian …
    const remaining = db.select().from(schema.posts).where(eq(schema.posts.authorId, other.id)).all();
    expect(remaining.map((post) => post.id).sort()).toEqual([foreignAudio, foreignPost, foreignReply, foreignNested].sort());
    expect(remaining.find((post) => post.id === foreignReply)).toMatchObject({ isReply: true, replyToId: null, rootId: null, status: "published" });
    expect(remaining.find((post) => post.id === foreignNested)).toMatchObject({ isReply: true, replyToId: foreignReply });
    expect(searchHits("Zeugenmarke").sort()).toEqual([foreignPost, foreignReply, foreignNested].sort());
    // … die Antwort zeigt, dass ihr Bezug entfernt wurde („Der ursprüngliche Beitrag wurde entfernt.“).
    const orphan = getThread(foreignReply, null)!;
    expect(orphan).toMatchObject({ parentRemoved: true, ancestors: [], replyTotal: 1 });
    expect(orphan.replies.map((reply) => reply.id)).toEqual([foreignNested]);
    // Dorians Meldung über den Beitrag der Zeugin bleibt der Moderation erhalten – ohne Absender.
    expect(db.select().from(schema.reports).where(eq(schema.reports.id, reportByDorian)).get()).toMatchObject({ reporterId: null, targetId: foreignPost, status: "open" });
    // Das Verbrauchsbuch der KI behält seine Zeilen (für die Grenze der Plattform), aber ohne Konto.
    const usageBefore = (before.ai_usage ?? []).length;
    expect((after.ai_usage ?? []).length).toBe(usageBefore + 3);
    // Die Zeugin selbst ist unberührt, ihre Mitteilungen über Dorian sind fort.
    expect(db.select().from(schema.users).where(eq(schema.users.id, other.id)).get()).toBeDefined();
    expect(db.select().from(schema.notifications).where(eq(schema.notifications.userId, other.id)).all()).toEqual([]);

    // Name und Adresse sind wieder frei.
    asGuest({ client: "203.0.113.80" });
    expect(await checkUsernameAction("dorian")).toEqual({ available: true, message: "Dieser Benutzername ist frei." });
  });

  it("die Sitzung eines gelöschten Kontos gilt nicht mehr – auch nicht auf einem zweiten Gerät", async () => {
    const gone = makeUser("fluechtig", { passwordHash: quickPasswordHash(password) });
    const secondDevice = makeSession(gone.id);
    asMember(gone.id);
    expect(await redirectOf(() => deleteAccountAction(initialFormState, form({ password })))).toBe("/?konto=geloescht");
    visit({ session: secondDevice.secret });
    expect(await createThinkleAction(initialThinkleFormState, form({ kind: "text", body: "Nach dem Löschen." }))).toMatchObject({ ok: false, needsLogin: true });
    asGuest({ client: "203.0.113.81" });
    expect((await loginAction(initialFormState, form({ identifier: "fluechtig", password }))).message).toContain("Die Zugangsdaten stimmen nicht.");
  });
});
