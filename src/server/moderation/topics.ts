import "server-only";

import { count, eq, max } from "drizzle-orm";
import { z } from "zod";

import { topicSeeds } from "@/config/topics";
import { db, schema } from "@/db";
import type { Topic } from "@/db/schema";
import { plural } from "@/lib/format";
import { newId } from "@/lib/ids";
import { cleanLine, countChars, slugify } from "@/lib/text";
import type { Result } from "@/server/posts/mutations";
import { foldText } from "@/server/search/query";
import { ensureTopics, topicPostCounts } from "@/server/topics";

import { fail, isActiveAdmin, NOT_ALLOWED } from "./guard";

const { topics, postTopics } = schema;

export const TOPIC_NAME_MAX = 40;
export const TOPIC_DESCRIPTION_MAX = 240;

// Die grobe Grenze steht vor dem Reinigen, die genaue (sichtbare Zeichen) danach.
const nameSchema = z
  .string()
  .max(TOPIC_NAME_MAX * 10, `Der Name eines Themas hat höchstens ${TOPIC_NAME_MAX} Zeichen.`)
  .transform(cleanLine)
  .refine((value) => countChars(value) >= 2, "Der Name eines Themas braucht mindestens 2 Zeichen.")
  .refine((value) => countChars(value) <= TOPIC_NAME_MAX, `Der Name eines Themas hat höchstens ${TOPIC_NAME_MAX} Zeichen.`);
const descriptionSchema = z
  .string()
  .max(TOPIC_DESCRIPTION_MAX * 10, `Die Beschreibung hat höchstens ${TOPIC_DESCRIPTION_MAX} Zeichen.`)
  .transform(cleanLine)
  .refine((value) => countChars(value) <= TOPIC_DESCRIPTION_MAX, `Die Beschreibung hat höchstens ${TOPIC_DESCRIPTION_MAX} Zeichen.`);
const hueSchema = z.number({ error: "Der Farbton ist eine ganze Zahl von 0 bis 359." }).int("Der Farbton ist eine ganze Zahl von 0 bis 359.").min(0, "Der Farbton liegt zwischen 0 und 359.").max(359, "Der Farbton liegt zwischen 0 und 359.");
const positionSchema = z.number({ error: "Die Position ist eine ganze Zahl ab 0." }).int("Die Position ist eine ganze Zahl ab 0.").min(0, "Die Position ist eine ganze Zahl ab 0.").max(9999, "Die Position ist höchstens 9999.");

const createSchema = z.object({ name: nameSchema, description: descriptionSchema.default(""), hue: hueSchema, position: positionSchema.optional() });
const updateSchema = z.object({ name: nameSchema.optional(), description: descriptionSchema.optional(), hue: hueSchema.optional(), position: positionSchema.optional() });

export type TopicInput = { name: string; description?: string; hue: number; position?: number };
export type TopicPatch = Partial<TopicInput>;

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Die Angaben zum Thema sind unvollständig.";
}

/** Gibt es schon ein anderes Thema, das (ohne Groß-/Kleinschreibung und Akzente) so heißt? */
function nameTaken(name: string, exceptId?: string): boolean {
  const folded = foldText(name);
  return db.select({ id: topics.id, name: topics.name }).from(topics).all().some((row) => row.id !== exceptId && foldText(row.name) === folded);
}

/**
 * Alle Themen für die Verwaltung, mit zwei Zahlen, die nicht dasselbe zählen:
 *
 * - `postCount`: die Beiträge, wie sie die Themenseite zählt und zeigt (öffentlich sichtbar, ohne
 *   Antworten) – aus derselben Zählung wie dort.
 * - `assignedCount`: alles, was das Thema trägt, auch Antworten, Entwürfe, Ausgeblendetes und
 *   Beiträge gesperrter Konten. Solange das nicht null ist, lässt sich das Thema nicht entfernen
 *   (`deleteTopic`).
 */
export function listTopicsForAdmin(adminId: string): Result<{ topics: Array<Topic & { postCount: number; assignedCount: number; isCurated: boolean }> }> {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  ensureTopics();
  const visible = topicPostCounts().total;
  const assigned = new Map(
    db.select({ topicId: postTopics.topicId, total: count() }).from(postTopics).groupBy(postTopics.topicId).all().map((row) => [row.topicId, row.total]),
  );
  const curated = new Set(topicSeeds.map((seed) => seed.slug));
  const rows = db.select().from(topics).orderBy(topics.position, topics.name).all();
  return {
    ok: true,
    topics: rows.map((row) => ({ ...row, postCount: visible.get(row.id) ?? 0, assignedCount: assigned.get(row.id) ?? 0, isCurated: curated.has(row.slug) })),
  };
}

/** Legt ein Thema an. Die Adresse (/themen/<slug>) entsteht aus dem Namen und bleibt danach stabil. */
export function createTopic(adminId: string, input: TopicInput): Result<{ id: string; slug: string }> {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  ensureTopics();

  const { name, description, hue } = parsed.data;
  const slug = slugify(name, 48);
  if (!slug) return fail("Der Name braucht mindestens einen Buchstaben oder eine Ziffer.");
  if (nameTaken(name)) return fail("Ein Thema mit diesem Namen gibt es schon.");
  if (db.select({ id: topics.id }).from(topics).where(eq(topics.slug, slug)).get()) {
    return fail("Ein Thema mit einer sehr ähnlichen Adresse gibt es schon. Wähle einen anderen Namen.");
  }

  const last = db.select({ value: max(topics.position) }).from(topics).get();
  const position = parsed.data.position ?? (last?.value ?? -1) + 1;
  const id = newId(10);
  db.insert(topics).values({ id, slug, name, description, hue, position, createdAt: Date.now() }).run();
  return { ok: true, id, slug };
}

/** Ändert Name, Beschreibung, Farbton oder Position. Die Adresse des Themas bleibt, wie sie ist. */
export function updateTopic(id: string, adminId: string, input: TopicPatch): Result {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const existing = db.select({ id: topics.id }).from(topics).where(eq(topics.id, id)).get();
  if (!existing) return fail("Dieses Thema gibt es nicht mehr.");

  const patch: Partial<Pick<Topic, "name" | "description" | "hue" | "position">> = {};
  if (parsed.data.name !== undefined) {
    if (nameTaken(parsed.data.name, id)) return fail("Ein anderes Thema heißt schon so.");
    patch.name = parsed.data.name;
  }
  if (parsed.data.description !== undefined) patch.description = parsed.data.description;
  if (parsed.data.hue !== undefined) patch.hue = parsed.data.hue;
  if (parsed.data.position !== undefined) patch.position = parsed.data.position;
  if (Object.keys(patch).length === 0) return { ok: true };

  db.update(topics).set(patch).where(eq(topics.id, id)).run();
  return { ok: true };
}

/**
 * Entfernt ein Thema – nur solange kein Beitrag es trägt und es nicht zum kuratierten
 * Grundbestand gehört (der würde beim nächsten Start wieder angelegt).
 */
export function deleteTopic(id: string, adminId: string): Result {
  if (!isActiveAdmin(adminId)) return fail(NOT_ALLOWED);
  const topic = db.select({ id: topics.id, slug: topics.slug }).from(topics).where(eq(topics.id, id)).get();
  if (!topic) return { ok: true };
  if (topicSeeds.some((seed) => seed.slug === topic.slug)) {
    return fail("Dieses Thema gehört zum Grundbestand und bleibt bestehen. Name und Beschreibung kannst du ändern.");
  }
  const used = db.select({ total: count() }).from(postTopics).where(eq(postTopics.topicId, id)).get()?.total ?? 0;
  if (used > 0) {
    return fail(
      `${plural(used, "Beitrag trägt", "Beiträge tragen")} dieses Thema. Solange das so ist, kann es nicht entfernt werden.`,
    );
  }
  db.delete(topics).where(eq(topics.id, id)).run();
  return { ok: true };
}
