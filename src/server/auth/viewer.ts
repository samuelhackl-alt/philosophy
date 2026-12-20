import "server-only";

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { cache } from "react";

import { db, schema } from "@/db";

import { readSession } from "./session";

/**
 * Das angemeldete Mitglied, so schmal wie möglich: alles, was hier steht, darf in die
 * Oberfläche gelangen. Passwort-Hash und E-Mail-Adresse gehören nicht dazu.
 */
export type Viewer = {
  id: string;
  sessionId: string;
  username: string;
  displayName: string;
  isAdmin: boolean;
  emailVerified: boolean;
  /** Änderungszeit des Profilbilds oder null, wenn keines hochgeladen wurde */
  avatarVersion: number | null;
};

/**
 * Wer schaut gerade? `null` für Gäste. Pro Anfrage wird nur einmal nachgesehen, egal wie viele
 * Komponenten fragen. Gesperrte Konten gelten als abgemeldet.
 */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const session = await readSession();
  if (!session) return null;
  const row = db
    .select({
      id: schema.users.id,
      username: schema.users.username,
      displayName: schema.users.displayName,
      role: schema.users.role,
      status: schema.users.status,
      emailVerifiedAt: schema.users.emailVerifiedAt,
      avatarVersion: schema.userAvatars.updatedAt,
    })
    .from(schema.users)
    .leftJoin(schema.userAvatars, eq(schema.userAvatars.userId, schema.users.id))
    .where(eq(schema.users.id, session.userId))
    .get();
  if (!row || row.status !== "active") return null;
  return {
    id: row.id,
    sessionId: session.sessionId,
    username: row.username,
    displayName: row.displayName,
    isAdmin: row.role === "admin",
    emailVerified: row.emailVerifiedAt !== null,
    avatarVersion: row.avatarVersion ?? null,
  };
});

/** Für Seiten, die ein Konto brauchen: leitet Gäste zur Anmeldung und danach zurück zu `path`. */
export async function requireViewer(path: string): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect(`/anmelden?weiter=${encodeURIComponent(path)}`);
  return viewer;
}

/** Für die Moderation. Wer keine Rechte hat, sieht dieselbe Seite wie bei einer falschen Adresse. */
export async function requireAdmin(path: string): Promise<Viewer> {
  const viewer = await requireViewer(path);
  if (!viewer.isAdmin) {
    const { notFound } = await import("next/navigation");
    notFound();
  }
  return viewer;
}
