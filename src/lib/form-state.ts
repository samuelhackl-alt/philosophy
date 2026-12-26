import type { z } from "zod";

/**
 * Antwort einer Server Action auf ein Formular (für `useActionState`).
 * `errors` gehören zu einzelnen Feldern, `message` zum ganzen Formular,
 * `values` füllt das Formular nach einem Fehler wieder (nie Passwörter).
 */
export type FormState<Field extends string = string> = {
  ok: boolean;
  message?: string;
  errors?: Partial<Record<Field, string>>;
  values?: Partial<Record<Field, string>>;
};

export const initialFormState: FormState<never> = { ok: false };

/** Erste Fehlermeldung je Feld aus einem zod-Fehler. */
export function fieldErrors<Field extends string>(error: z.ZodError): Partial<Record<Field, string>> {
  const result: Partial<Record<Field, string>> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "") as Field;
    if (field && !result[field]) result[field] = issue.message;
  }
  return result;
}

/**
 * Die Meldung zum ganzen Formular, wenn die Action nur einzelne Felder beanstandet (`errors` ohne
 * `message`): Wer nicht sieht, was sich unter den Feldern getan hat, erfährt so, dass etwas fehlt.
 * `null`, wenn kein Feld beanstandet ist.
 */
export function fieldErrorSummary(errors: Partial<Record<string, string>> | null | undefined): string | null {
  const count = errors ? Object.values(errors).filter(Boolean).length : 0;
  if (count === 0) return null;
  return count === 1 ? "Eine Angabe stimmt noch nicht. Der Hinweis steht beim Feld." : `${count} Angaben stimmen noch nicht. Die Hinweise stehen bei den Feldern.`;
}

/** Liest ein Textfeld aus FormData; Dateien und fehlende Felder werden zu "". */
export function formText(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}
