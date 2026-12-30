"use server";

import { z } from "zod";

import type { ActionResult } from "@/lib/action-result";
import { getViewer } from "@/server/auth/viewer";
import { type AuthorTab, getPost, listBookmarks, listByAuthor, listByTopic, listReplies, listStream, publicPostIds } from "@/server/posts/queries";
import type { PostPage, StreamTab } from "@/server/posts/types";
import { RATE, rateLimit, retryText } from "@/server/rate-limit";
import { clientKey } from "@/server/request";

/**
 * „Mehr laden“: die nächste Seite einer Liste von Beiträgen. Jede Funktion bekommt zuletzt den
 * Cursor der vorigen Seite (`PostPage.nextCursor`); alles davor bindet die Seite, die die Liste
 * zeigt:
 *
 *   <PostList initial={page} loadMore={loadStreamPage.bind(null, "neu")} />
 *
 * Wer schaut, liest jede Funktion selbst aus der Sitzung – nie aus den Argumenten.
 */

export type LoadedPage = ActionResult<PostPage>;

const idSchema = z.string().min(1).max(40);
const cursorSchema = z.string().min(1).max(80);
const streamTabSchema = z.enum(["fuer-dich", "neu", "resonanz"]);
const authorTabSchema = z.enum(["thinkles", "essays", "antworten"]);
const topicSortSchema = z.enum(["neu", "resonanz"]);

type Refused = { ok: false; error: string };

const INVALID: Refused = { ok: false, error: "Mehr ließ sich nicht laden. Bitte lade die Seite neu." };

/** Nachladen ist Lesen, aber kein Freibrief: dieselbe Grenze wie für die Suche. */
async function tooFast(): Promise<Refused | null> {
  const limit = rateLimit(`stream:${await clientKey()}`, RATE.searchPerClient.limit, RATE.searchPerClient.windowMs);
  if (limit.ok) return null;
  return { ok: false, error: `Das war sehr schnell hintereinander. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };
}

/** Strom im Denkraum: „Für dich“, „Neu“ oder „Resonanz“. */
export async function loadStreamPage(tab: StreamTab, cursor: string): Promise<LoadedPage> {
  const parsed = z.tuple([streamTabSchema, cursorSchema]).safeParse([tab, cursor]);
  if (!parsed.success) return INVALID;
  const limited = await tooFast();
  if (limited) return limited;
  const viewer = await getViewer();
  if (parsed.data[0] === "fuer-dich" && !viewer) return { ok: false, error: "Melde dich an, um deinen Strom zu sehen.", needsLogin: true };
  return { ok: true, ...listStream({ tab: parsed.data[0], viewer, cursor: parsed.data[1] }) };
}

/** Beiträge zu einem Thema, nach Zeit oder nach Resonanz. */
export async function loadTopicPage(topicId: string, sort: "neu" | "resonanz", cursor: string): Promise<LoadedPage> {
  const parsed = z.tuple([idSchema, topicSortSchema, cursorSchema]).safeParse([topicId, sort, cursor]);
  if (!parsed.success) return INVALID;
  const limited = await tooFast();
  if (limited) return limited;
  const viewer = await getViewer();
  return { ok: true, ...listByTopic({ topicId: parsed.data[0], sort: parsed.data[1], viewer, cursor: parsed.data[2] }) };
}

/** Beiträge eines Kopfs: Thinkles, Essays oder Antworten. */
export async function loadAuthorPage(authorId: string, tab: AuthorTab, cursor: string): Promise<LoadedPage> {
  const parsed = z.tuple([idSchema, authorTabSchema, cursorSchema]).safeParse([authorId, tab, cursor]);
  if (!parsed.success) return INVALID;
  const limited = await tooFast();
  if (limited) return limited;
  const viewer = await getViewer();
  return { ok: true, ...listByAuthor({ authorId: parsed.data[0], tab: parsed.data[1], viewer, cursor: parsed.data[2] }) };
}

/** Die eigene Bibliothek. */
export async function loadLibraryPage(cursor: string): Promise<LoadedPage> {
  const parsed = cursorSchema.safeParse(cursor);
  if (!parsed.success) return INVALID;
  const limited = await tooFast();
  if (limited) return limited;
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "Melde dich an, um deine Bibliothek zu sehen.", needsLogin: true };
  return { ok: true, ...listBookmarks({ viewer, cursor: parsed.data }) };
}

/**
 * Antworten in einem Gespräch, im Verlauf (älteste zuerst). `withoutEssays`: ohne Repliken – so
 * zeigt es die Leseansicht eines Essays, die Repliken in einer eigenen Liste führt.
 */
export async function loadRepliesPage(postId: string, withoutEssays: boolean, cursor: string): Promise<LoadedPage> {
  const parsed = z.tuple([idSchema, z.boolean(), cursorSchema]).safeParse([postId, withoutEssays, cursor]);
  if (!parsed.success) return INVALID;
  const limited = await tooFast();
  if (limited) return limited;
  const viewer = await getViewer();
  // Das Gespräch gehört zu einem Beitrag, den diese Person sehen darf – wie auf seiner Seite.
  if (!getPost(parsed.data[0], viewer)) return { ok: false, error: "Diesen Beitrag gibt es nicht mehr. Lade die Seite neu." };
  return { ok: true, ...listReplies({ postId: parsed.data[0], viewer, withoutEssays: parsed.data[1], cursor: parsed.data[2] }) };
}

/** So viele Beiträge einer gemerkten Liste prüft eine Anfrage höchstens. */
const STILL_PUBLIC_MAX = 500;

/**
 * Zurück auf einer Liste, die der Browser sich gemerkt hatte (`post-list-memory.ts`): Welche dieser
 * Beiträge sind noch öffentlich zu sehen? Die Antwort nennt nur Kennungen – dieselbe Auskunft gibt
 * die Seite jedes Beitrags. Was fehlt, nimmt die Liste heraus (inzwischen ausgeblendet,
 * zurückgezogen, gelöscht oder von einem gesperrten Konto).
 */
export async function stillPublicPosts(ids: string[]): Promise<ActionResult<{ ids: string[] }>> {
  const parsed = z.array(idSchema).min(1).max(STILL_PUBLIC_MAX).safeParse(ids);
  if (!parsed.success) return INVALID;
  const limited = await tooFast();
  if (limited) return limited;
  return { ok: true, ids: publicPostIds(parsed.data) };
}
