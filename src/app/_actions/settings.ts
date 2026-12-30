"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { limits } from "@/config/site";
import { type ActionResult, loginRequired } from "@/lib/action-result";
import { type FormState, fieldErrors, formText } from "@/lib/form-state";
import { changePasswordSchema } from "@/lib/validation/auth";
import { type ProfileField, profileSchema } from "@/lib/validation/profile";
import { changePassword, deleteAccount, passwordMatches } from "@/server/auth/accounts";
import { endSession, revokeAllSessions, revokeSession } from "@/server/auth/session";
import { getViewer } from "@/server/auth/viewer";
import { removeAvatar, setAvatar, sniffAvatarType, updateProfile } from "@/server/people";
import { RATE, rateLimit, retryText } from "@/server/rate-limit";
import { safeNextPath } from "@/server/request";
import { replaceTopicFollows } from "@/server/topics";

const SIGNED_OUT = "Deine Sitzung ist abgelaufen. Bitte melde dich neu an.";
const MINUTE = 60_000;

/* ─────────────────────────────── Profil ─────────────────────────────── */

/**
 * Felder: `displayName`, `tagline`, `bio`, `website`. Jede Ablehnung trägt das Abgeschickte in `values` –
 * auch die ohne Sitzung: Das Formular nimmt nach der Antwort deren Stand an, ohne `values` wäre das Getippte fort.
 */
export async function updateProfileAction(_previous: FormState<ProfileField>, formData: FormData): Promise<FormState<ProfileField>> {
  const values = {
    displayName: formText(formData, "displayName").slice(0, 200),
    tagline: formText(formData, "tagline").slice(0, 1000),
    bio: formText(formData, "bio").slice(0, 5000),
    website: formText(formData, "website").slice(0, 500),
  };
  const viewer = await getViewer();
  if (!viewer) return { ok: false, message: SIGNED_OUT, values };
  const parsed = profileSchema.safeParse(values);
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), values };
  const limit = rateLimit(`profil:${viewer.id}`, RATE.profilePerUser.limit, RATE.profilePerUser.windowMs);
  if (!limit.ok) return { ok: false, message: `Das waren viele Änderungen in kurzer Zeit. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.`, values };
  updateProfile(viewer.id, parsed.data);
  revalidatePath("/", "layout");
  return { ok: true, message: "Dein Profil ist gespeichert.", values: parsed.data };
}

/**
 * Feld: `avatar` (Bilddatei; die Oberfläche verkleinert sie vorher auf 256 px). Der Typ wird am
 * Dateianfang erkannt, nicht dem Browser geglaubt.
 */
export async function setAvatarAction(_previous: FormState<"avatar">, formData: FormData): Promise<FormState<"avatar">> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, message: SIGNED_OUT };
  const limit = rateLimit(`profilbild:${viewer.id}`, 20, 10 * MINUTE);
  if (!limit.ok) return { ok: false, message: `Das waren viele Bilder in kurzer Zeit. Versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };

  const file = formData.get("avatar");
  if (!(file instanceof File) || file.size === 0) return { ok: false, errors: { avatar: "Bitte wähle ein Bild aus." } };
  if (file.size > limits.avatarBytes) {
    return { ok: false, errors: { avatar: `Das Bild ist zu groß (höchstens ${Math.round(limits.avatarBytes / 1000)} kB).` } };
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = sniffAvatarType(bytes);
  if (!mime) return { ok: false, errors: { avatar: "Bitte nimm ein Bild im Format JPEG, PNG oder WebP." } };
  setAvatar(viewer.id, bytes, mime);
  revalidatePath("/", "layout");
  return { ok: true, message: "Dein Profilbild ist gespeichert." };
}

export async function removeAvatarAction(): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(SIGNED_OUT);
  removeAvatar(viewer.id);
  revalidatePath("/", "layout");
  return { ok: true };
}

/* ─────────────────────────────── Sicherheit ─────────────────────────────── */

/** Felder: `current`, `password`. Alle anderen Geräte werden danach abgemeldet. */
export async function changePasswordAction(
  _previous: FormState<"current" | "password">,
  formData: FormData,
): Promise<FormState<"current" | "password">> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, message: SIGNED_OUT };
  const parsed = changePasswordSchema.safeParse({ current: formText(formData, "current"), password: formText(formData, "password") });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error) };
  const limit = rateLimit(`passwort:${viewer.id}`, 8, 15 * MINUTE);
  if (!limit.ok) return { ok: false, message: `Zu viele Versuche. Bitte versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };
  if (parsed.data.current === parsed.data.password) {
    return { ok: false, errors: { password: "Das neue Passwort muss sich vom aktuellen unterscheiden." } };
  }
  const changed = await changePassword(viewer.id, viewer.sessionId, parsed.data.current, parsed.data.password);
  if (!changed) return { ok: false, errors: { current: "Das aktuelle Passwort stimmt nicht." } };
  return { ok: true, message: "Dein Passwort ist geändert. Alle anderen Geräte wurden abgemeldet." };
}

/** Meldet ein einzelnes Gerät ab. Ist es das eigene, geht es zurück zur Startseite. */
export async function revokeSessionAction(sessionId: string): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(SIGNED_OUT);
  if (typeof sessionId !== "string" || sessionId.length > 40) return { ok: false, error: "Diese Sitzung gibt es nicht mehr." };
  if (sessionId === viewer.sessionId) {
    await endSession();
    redirect("/");
  }
  revokeSession(viewer.id, sessionId);
  revalidatePath("/einstellungen");
  return { ok: true };
}

export async function revokeOtherSessionsAction(): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!viewer) return loginRequired(SIGNED_OUT);
  revokeAllSessions(viewer.id, viewer.sessionId);
  revalidatePath("/einstellungen");
  return { ok: true };
}

/**
 * Feld: `password`. Löscht das Konto mit allem, was es erstellt hat – endgültig. Die Oberfläche
 * fragt vorher ausdrücklich nach.
 */
export async function deleteAccountAction(_previous: FormState<"password">, formData: FormData): Promise<FormState<"password">> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, message: SIGNED_OUT };
  const limit = rateLimit(`passwort:${viewer.id}`, 8, 15 * MINUTE);
  if (!limit.ok) return { ok: false, message: `Zu viele Versuche. Bitte versuch es ${retryText(limit.retryAfterSeconds)} noch einmal.` };
  const password = formText(formData, "password");
  if (password === "" || password.length > limits.passwordMax || !(await passwordMatches(viewer.id, password))) {
    return { ok: false, errors: { password: "Das Passwort stimmt nicht." } };
  }
  await deleteAccount(viewer.id);
  await endSession();
  revalidatePath("/", "layout");
  redirect("/?konto=geloescht");
}

/* ─────────────────────────────── Willkommen: Themen wählen ─────────────────────────────── */

/** Felder: `topic` (mehrfach, Themen-IDs), `weiter` (Ziel danach). Setzt die gefolgten Themen auf genau diese Auswahl. */
export async function saveTopicFollowsAction(formData: FormData): Promise<void> {
  const viewer = await getViewer();
  if (!viewer) redirect("/anmelden?weiter=/willkommen");
  const topicIds = formData
    .getAll("topic")
    .filter((value): value is string => typeof value === "string" && value.length <= 40)
    .slice(0, 60);
  replaceTopicFollows(viewer.id, topicIds);
  revalidatePath("/", "layout");
  redirect(safeNextPath(formText(formData, "weiter"), "/"));
}
