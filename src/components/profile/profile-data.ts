import "server-only";

import { notFound } from "next/navigation";
import { cache } from "react";

import { getViewer } from "@/server/auth/viewer";
import { getProfile } from "@/server/people";

/**
 * Profil zu einem Benutzernamen aus der Adresse – je Anfrage nur einmal gelesen (Metadaten und
 * Seite teilen sich das Ergebnis). Unbekannte und gesperrte Konten liefern `null`.
 */
export const loadProfile = cache(async (rawUsername: string) => {
  const viewer = await getViewer();
  let username = rawUsername;
  try {
    username = decodeURIComponent(rawUsername);
  } catch {
    // Kaputte Prozentfolge: so kann kein Benutzername aussehen.
  }
  // Benutzernamen bestehen nur aus a–z, 0–9 und _ – alles andere gibt es nicht.
  const profile = /^[a-zA-Z0-9_]{1,40}$/.test(username) ? getProfile(username, viewer?.id ?? null) : null;
  return { viewer, profile };
});

/** Wie `loadProfile`, aber unbekannte Profile enden auf der Seite „Nicht gefunden“. */
export async function requireProfile(rawUsername: string) {
  const { viewer, profile } = await loadProfile(rawUsername);
  if (!profile) notFound();
  return { viewer, profile };
}
