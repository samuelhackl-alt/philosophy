"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ADMIN_PATH, removeSummaryText, seedSummaryText } from "@/components/admin/params";
import { type FormState, formText } from "@/lib/form-state";
import { plural } from "@/lib/format";
import { aiEnabled, decideModerationReview, requestModerationReview } from "@/server/ai";
import { requireAdmin, type Viewer } from "@/server/auth/viewer";
import { removeDemo, seedDemo } from "@/server/demo";
import {
  createTopic,
  deleteTopic,
  dismissReport,
  reinstateAccount,
  resolveReport,
  suspendAccount,
  TOPIC_DESCRIPTION_MAX,
  TOPIC_NAME_MAX,
  unhidePostAsAdmin,
  updateTopic,
} from "@/server/moderation";

/**
 * Die Entscheidungen der Moderation. Jede Action prüft die Sitzung selbst (`requireAdmin`:
 * Gäste gehen zur Anmeldung, Mitglieder ohne Rechte sehen „nicht gefunden“), jede Eingabe geht
 * durch zod, und die Fachfunktionen prüfen die Rolle noch einmal in der Datenbank.
 */

export type AdminResult = { ok: true; message: string } | { ok: false; error: string };

const INVALID = { ok: false as const, error: "Das hat nicht geklappt. Lade die Seite neu und versuch es noch einmal." };

const idSchema = z.string().regex(/^[a-z0-9]{6,40}$/);
const reasonSchema = z.string().max(300, "Die Begründung hat höchstens 300 Zeichen.");

function admin(): Promise<Viewer> {
  return requireAdmin(ADMIN_PATH);
}

function done(message: string): AdminResult {
  revalidatePath(ADMIN_PATH);
  return { ok: true, message };
}

/* ─────────────────────────────── Meldungen ─────────────────────────────── */

/** „Veto bestätigen“: blendet den Beitrag aus und benachrichtigt die Verfasserin oder den Verfasser. */
export async function confirmVetoAction(reviewId: string): Promise<AdminResult> {
  const viewer = await admin();
  if (!idSchema.safeParse(reviewId).success) return INVALID;
  const result = decideModerationReview(reviewId, viewer.id, "bestaetigt");
  if (!result.ok) return result;
  return done(
    result.hidden
      ? "Veto bestätigt. Der Beitrag ist ausgeblendet, die Verfasserin oder der Verfasser wurde benachrichtigt."
      : "Entscheidung festgehalten. Am Beitrag hat sich nichts geändert.",
  );
}

/** „Empfehlung ablehnen“: Beitrag und Meldungen bleiben, wie sie sind. */
export async function rejectReviewAction(reviewId: string): Promise<AdminResult> {
  const viewer = await admin();
  if (!idSchema.safeParse(reviewId).success) return INVALID;
  const result = decideModerationReview(reviewId, viewer.id, "abgelehnt");
  if (!result.ok) return result;
  return done("Empfehlung abgelehnt. Der Beitrag bleibt sichtbar, die Meldung bleibt offen.");
}

/** „Ausblenden“ mit Begründung: entscheidet die Meldung als berechtigt. */
export async function hideReportedAction(reportId: string, input: { reason?: string }): Promise<AdminResult> {
  const viewer = await admin();
  const parsed = z.object({ reportId: idSchema, reason: reasonSchema.optional() }).safeParse({ reportId, reason: input?.reason });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.path[0] === "reason" ? (parsed.error.issues[0]?.message ?? INVALID.error) : INVALID.error };
  const result = resolveReport(parsed.data.reportId, viewer.id, { hide: true, reason: parsed.data.reason });
  if (!result.ok) return result;
  const closed = result.closed > 1 ? ` ${plural(result.closed, "Meldung", "Meldungen")} dazu sind erledigt.` : "";
  return done(`Der Beitrag ist ausgeblendet. Die Verfasserin oder der Verfasser wurde benachrichtigt.${closed}`);
}

/** „Meldung verwerfen“; mit `all` alle offenen Meldungen zu demselben Ziel. */
export async function dismissReportAction(reportId: string, input: { all?: boolean }): Promise<AdminResult> {
  const viewer = await admin();
  const parsed = z.object({ reportId: idSchema, all: z.boolean().optional() }).safeParse({ reportId, all: input?.all });
  if (!parsed.success) return INVALID;
  const result = dismissReport(parsed.data.reportId, viewer.id, { all: parsed.data.all });
  if (!result.ok) return result;
  return done(result.closed > 1 ? `${plural(result.closed, "Meldung", "Meldungen")} verworfen. Am Ziel hat sich nichts geändert.` : "Meldung verworfen. Am Ziel hat sich nichts geändert.");
}

/** „KI-Prüfung anfordern“: Die Empfehlung entsteht im Hintergrund; die Seite fragt den Stand ab. */
export async function requestReviewAction(postId: string, reportId: string | null): Promise<AdminResult> {
  await admin();
  const parsed = z.object({ postId: idSchema, reportId: idSchema.nullable() }).safeParse({ postId, reportId });
  if (!parsed.success) return INVALID;
  if (!aiEnabled()) return { ok: false, error: "Die KI-Moderation ist nicht eingerichtet. Entscheide bitte selbst." };
  const result = requestModerationReview({ postId: parsed.data.postId, reportId: parsed.data.reportId, trigger: "manual" });
  if (!result.ok) return result;
  return done("Die KI-Moderation prüft den Beitrag. Das dauert einen Augenblick.");
}

/* ─────────────────────────────── Beiträge ─────────────────────────────── */

/** „Wieder einblenden“: Der Beitrag ist wieder öffentlich und in der Suche. */
export async function unhidePostAction(postId: string): Promise<AdminResult> {
  const viewer = await admin();
  if (!idSchema.safeParse(postId).success) return INVALID;
  const result = unhidePostAsAdmin(postId, viewer.id);
  if (!result.ok) return result;
  return done("Der Beitrag ist wieder für alle sichtbar.");
}

/* ─────────────────────────────── Themen ─────────────────────────────── */

export type TopicField = "name" | "description" | "hue" | "position";

const topicSchema = z.object({
  id: z.union([z.literal(""), idSchema]),
  name: z.string().max(TOPIC_NAME_MAX * 4),
  description: z.string().max(TOPIC_DESCRIPTION_MAX * 4),
  hue: z
    .string()
    .regex(/^\d{1,3}$/, "Der Farbton ist eine ganze Zahl von 0 bis 359.")
    .transform(Number),
  position: z.union([z.literal(""), z.string().regex(/^\d{1,4}$/, "Die Position ist eine ganze Zahl ab 0.")]),
});

/**
 * Legt ein Thema an (ohne `id`) oder ändert eines. Formularfelder: `id`, `name`, `description`,
 * `hue` (0–359), `position` (leer = ans Ende, nur beim Anlegen).
 */
export async function saveTopicAction(_previous: FormState<TopicField>, formData: FormData): Promise<FormState<TopicField>> {
  const viewer = await admin();
  const values = {
    name: formText(formData, "name"),
    description: formText(formData, "description"),
    hue: formText(formData, "hue"),
    position: formText(formData, "position").trim(),
  };
  const parsed = topicSchema.safeParse({ id: formText(formData, "id"), ...values });
  if (!parsed.success) {
    const errors: Partial<Record<TopicField, string>> = {};
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0]);
      if (field === "hue" || field === "position") errors[field] ??= issue.message;
      else if (field === "name") errors.name ??= `Der Name eines Themas hat höchstens ${TOPIC_NAME_MAX} Zeichen.`;
      else if (field === "description") errors.description ??= `Die Beschreibung hat höchstens ${TOPIC_DESCRIPTION_MAX} Zeichen.`;
    }
    return { ok: false, message: Object.keys(errors).length === 0 ? INVALID.error : undefined, errors, values };
  }

  const { id, name, description, hue } = parsed.data;
  const position = parsed.data.position === "" ? undefined : Number(parsed.data.position);
  const result = id ? updateTopic(id, viewer.id, { name, description, hue, position }) : createTopic(viewer.id, { name, description, hue, position });
  if (!result.ok) {
    // Die Fachfunktion meldet einen Satz; er gehört zu dem Feld, von dem er spricht.
    const field: TopicField | null = /Name|heißt|Adresse/.test(result.error) ? "name" : /Beschreibung/.test(result.error) ? "description" : /Farbton/.test(result.error) ? "hue" : /Position/.test(result.error) ? "position" : null;
    return field ? { ok: false, errors: { [field]: result.error }, values } : { ok: false, message: result.error, values };
  }
  revalidatePath(ADMIN_PATH);
  return { ok: true, message: id ? `„${name.trim()}“ ist gespeichert.` : `Das Thema „${name.trim()}“ ist angelegt.` };
}

/** Entfernt ein Thema, das kein Beitrag trägt und das nicht zum Grundbestand gehört. */
export async function deleteTopicAction(topicId: string): Promise<AdminResult> {
  const viewer = await admin();
  if (!idSchema.safeParse(topicId).success) return INVALID;
  const result = deleteTopic(topicId, viewer.id);
  if (!result.ok) return result;
  return done("Das Thema ist entfernt.");
}

/* ─────────────────────────────── Konten ─────────────────────────────── */

/** „Sperren“: Sitzungen enden sofort, die Beiträge verschwinden aus der Öffentlichkeit. */
export async function suspendAccountAction(userId: string): Promise<AdminResult> {
  const viewer = await admin();
  if (!idSchema.safeParse(userId).success) return INVALID;
  const result = suspendAccount(userId, viewer.id);
  if (!result.ok) return result;
  return done("Das Konto ist gesperrt. Seine Beiträge sind nicht mehr öffentlich zu sehen.");
}

/** „Entsperren“: Das Mitglied kann sich wieder anmelden, seine Beiträge sind wieder sichtbar. */
export async function reinstateAccountAction(userId: string): Promise<AdminResult> {
  const viewer = await admin();
  if (!idSchema.safeParse(userId).success) return INVALID;
  const result = reinstateAccount(userId, viewer.id);
  if (!result.ok) return result;
  return done("Das Konto ist entsperrt. Das Mitglied kann sich wieder anmelden.");
}

/* ─────────────────────────────── Betrieb ─────────────────────────────── */

/** „Beispielinhalte einspielen“. */
export async function seedDemoAction(): Promise<AdminResult> {
  const viewer = await admin();
  try {
    const result = seedDemo(viewer.id);
    if (!result.ok) return result;
    revalidatePath("/", "layout");
    return { ok: true, message: seedSummaryText(result.summary) };
  } catch (error) {
    console.error("Einspielen der Beispielinhalte fehlgeschlagen", error);
    return { ok: false, error: "Die Beispielinhalte konnten nicht eingespielt werden. Was schon angelegt wurde, bleibt; versuch es noch einmal oder sieh ins Server-Protokoll." };
  }
}

/** „Beispielinhalte entfernen“: alles, was als Beispiel markiert ist – und nur das. */
export async function removeDemoAction(): Promise<AdminResult> {
  const viewer = await admin();
  try {
    const result = await removeDemo(viewer.id);
    if (!result.ok) return result;
    revalidatePath("/", "layout");
    return { ok: true, message: removeSummaryText(result.summary) };
  } catch (error) {
    console.error("Entfernen der Beispielinhalte fehlgeschlagen", error);
    return { ok: false, error: "Die Beispielinhalte konnten nicht entfernt werden. Es wurde nichts verändert; versuch es noch einmal oder sieh ins Server-Protokoll." };
  }
}
