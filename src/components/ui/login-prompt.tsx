import type { ReactNode } from "react";

import { site } from "@/config/site";

import { LinkButton } from "./button";
import { cx } from "./cx";

/** Adresse der Anmeldung, die danach zu `next` zurückführt (nur eigene Pfade, siehe `safeNextPath`). */
export function loginHref(next?: string | null): string {
  return next && next !== "/" ? `/anmelden?weiter=${encodeURIComponent(next)}` : "/anmelden";
}

type LoginPromptProps = {
  /** Pfad der aktuellen Seite (mit Suchteil); dorthin geht es nach der Anmeldung zurück */
  next?: string | null;
  /** Überschrift der Einladung */
  title?: string;
  /** Ein Satz dazu, was mit einem Konto möglich wird */
  text?: ReactNode;
  /** Überschriftenebene, passend zur Stelle. Standard: h2 */
  as?: "h2" | "h3";
  /** ohne Blase und linksbündig – für schmale Stellen und für den Dialog */
  compact?: boolean;
  className?: string;
};

/**
 * Die ruhige Einladung für Gäste, die etwas tun wollen, wofür es ein Konto braucht:
 * „Konto erstellen“ (der nächste Schritt) und „Anmelden“. Im Fluss einer Seite direkt
 * verwenden; aus einem Bedienelement heraus öffnet `useLoginPrompt()` dieselbe Einladung
 * als Dialog.
 */
export function LoginPrompt({
  next,
  title = "Denk mit.",
  text = `Mit einem Konto kannst du Thinkles teilen, antworten, Resonanz geben und Köpfen folgen. ${site.name} ist kostenlos und kommt ohne Werbung aus.`,
  as: Heading = "h2",
  compact = false,
  className,
}: LoginPromptProps) {
  return (
    <div className={cx("empty", compact && "empty--start", className)}>
      {compact ? null : <span className="empty__bubble glass" aria-hidden="true" />}
      <Heading className="empty__title">{title}</Heading>
      <p className="empty__text">{text}</p>
      <div className="empty__actions">
        <LinkButton href="/registrieren" variant="primary">
          Konto erstellen
        </LinkButton>
        <LinkButton href={loginHref(next)} variant="secondary">
          Anmelden
        </LinkButton>
      </div>
    </div>
  );
}
