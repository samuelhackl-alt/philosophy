/**
 * Antwort einer Server Action, die von einem Bedienelement ausgelöst wird (Resonanz, Folgen,
 * Löschen …). `needsLogin` sagt der Oberfläche, dass sie zur Anmeldung einladen soll.
 */
export type ActionResult<T = unknown> = ({ ok: true } & T) | { ok: false; error: string; needsLogin?: boolean };

export function loginRequired(error: string): { ok: false; error: string; needsLogin: true } {
  return { ok: false, error, needsLogin: true };
}

/** Antwort auf das Formular „Thinkle erstellen“ (für `useActionState`). */
export type ThinkleFormState = {
  ok: boolean;
  message?: string;
  /** nach dem Teilen: die neue Thinkle */
  postId?: string;
  href?: string;
  /** Die Sitzung fehlt (abgelaufen, abgemeldet): die Oberfläche bietet den Weg zur Anmeldung an. */
  needsLogin?: boolean;
  /**
   * nach einem Fehlschlag: der abgeschickte Text. Ohne Skript zeichnet der Server das Formular damit neu –
   * sonst wäre das Feld nach der Meldung leer. (Mit Skript steht der Text ohnehin noch im Feld.)
   */
  values?: { body?: string };
};

export const initialThinkleFormState: ThinkleFormState = { ok: false };

/** Teilen ohne Sitzung: bei einer Antwort ist vom Antworten die Rede, nicht von einer Thinkle. */
export function thinkleLoginRequired(isReply: boolean): ThinkleFormState {
  return { ok: false, message: isReply ? "Melde dich an, um zu antworten." : "Melde dich an, um eine Thinkle zu teilen.", needsLogin: true };
}
