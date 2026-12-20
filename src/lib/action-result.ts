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
};

export const initialThinkleFormState: ThinkleFormState = { ok: false };
