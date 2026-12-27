import "server-only";

import { redirect } from "next/navigation";
import { z } from "zod";

import { formText } from "@/lib/form-state";
import { getViewer } from "@/server/auth/viewer";
import { safeNextPath } from "@/server/request";

/** Felder eines Umschalter-Formulars (<ToggleForm>): Kennung und gewünschter Stand („1“ = an, „0“ = aus). */
const toggleFormSchema = z.object({ id: z.string().min(1).max(40), on: z.enum(["0", "1"]) });

/**
 * Der Weg eines Umschalters ohne Skript (Resonanz, Bibliothek, Folgen): liest `id`, `on` und
 * `weiter` aus dem Formular, ruft damit `apply` – die Action, die auch der Knopf mit Skript ruft,
 * mit derselben Prüfung von Sitzung, Eingabe und Grenze – und schickt den Browser zurück auf die
 * Seite, von der das Formular kam. `weiter` ist nur ein eigener Pfad (`safeNextPath`), sonst geht
 * es zum Denkraum. Gäste landen bei der Anmeldung, mit dem Weg zurück.
 *
 * Lehnt `apply` ab (unbekannter Beitrag, zu viele Versuche), kommt die Seite unverändert zurück:
 * Der Knopf zeigt weiter den alten Stand.
 */
export async function runToggleForm(formData: FormData, apply: (id: string, on: boolean) => Promise<unknown>): Promise<never> {
  const back = safeNextPath(formText(formData, "weiter"), "/");
  const viewer = await getViewer();
  if (!viewer) redirect(back === "/" ? "/anmelden" : `/anmelden?weiter=${encodeURIComponent(back)}`);
  const parsed = toggleFormSchema.safeParse({ id: formText(formData, "id"), on: formText(formData, "on") });
  if (parsed.success) await apply(parsed.data.id, parsed.data.on === "1");
  redirect(back);
}
