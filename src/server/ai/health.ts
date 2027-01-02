import "server-only";

import { env } from "@/lib/env";

import { type AiError, type AiErrorKind, isSetupProblem } from "./types";

/**
 * Merkt sich, ob die KI zuletzt an der Einrichtung gescheitert ist (falscher Schlüssel, unbekanntes
 * Modell, kein Guthaben, abgewiesene Anfrage). Mitglieder lesen dann nur „Die KI ist gerade nicht
 * erreichbar“ – der Betreiber muss mehr erfahren: eine deutliche Zeile im Protokoll und einen
 * Hinweis oben unter /admin, bis ein Aufruf wieder gelingt.
 *
 * Der Stand liegt im Arbeitsspeicher des Servers (wie der letzte Fehler beim E-Mail-Versand): Nach
 * einem Neustart setzt ihn die Prüfung beim Start (`checkAiSetup()`) oder der nächste Aufruf neu.
 */
export type AiSetupProblem = { at: number; kind: AiErrorKind; model: string; message: string };

type Store = { problem?: AiSetupProblem | null };
const globalStore = globalThis as typeof globalThis & { __thinkleAiHealth?: Store };
const store: Store = (globalStore.__thinkleAiHealth ??= {});

/**
 * Nach jedem gescheiterten Aufruf des Anbieters: schreibt die Zeile für den Betreiber ins Protokoll
 * und merkt sich Fehler der Einrichtung. `during` sagt, wobei es geschah (Zweck des Aufrufs oder
 * „Prüfung beim Start“). Prompt und Antwort stehen nie in der Zeile.
 */
export function noteAiFailure(error: AiError, model: string, during: string): void {
  const setup = isSetupProblem(error.kind);
  if (setup) store.problem = { at: Date.now(), kind: error.kind, model, message: error.operatorMessage };
  // Hat das Modell geantwortet – wenn auch ablehnend oder unbrauchbar –, stimmt die Einrichtung.
  else if (ANSWERED.has(error.kind)) store.problem = null;
  if (env.NODE_ENV === "test") return;
  const line = aiFailureLine(error, model, during);
  if (setup) console.error(line);
  else console.warn(line);
}

/**
 * Die Zeile fürs Protokoll. Vom Anbieter steht darin nur, was `AiError` durchlässt: Status,
 * Fehlerart, Kennung der Anfrage – und bei Fehlern der Einrichtung seine bereinigte Meldung.
 */
export function aiFailureLine(error: AiError, model: string, during: string): string {
  return `[ki] ${during} gescheitert (${error.kind}, modell=${model || "-"}): ${error.operatorMessage}`;
}

const ANSWERED: ReadonlySet<AiErrorKind> = new Set(["refusal", "truncated", "invalid_output"]);

/** Der Dienst nimmt die Anfrage nur ohne den Ersatzweg bei Ablehnungen an (einmal je Serverstart gemeldet). */
export function noteAiFallbackOff(model: string): void {
  if (env.NODE_ENV === "test") return;
  console.warn(
    `[ki] Der Anbieter nimmt Anfragen an ${model} für dieses Konto nur ohne Ersatzmodell an. Die KI arbeitet; lehnt das Modell einen Inhalt ab, bleibt es bei der Ablehnung.`,
  );
}

/** Nach jedem gelungenen Aufruf: Die Einrichtung stimmt offenbar wieder. */
export function noteAiSuccess(): void {
  store.problem = null;
}

/** Woran die KI zuletzt wegen der Einrichtung gescheitert ist – oder null. */
export function lastAiSetupProblem(): AiSetupProblem | null {
  return store.problem ?? null;
}

/**
 * Derselbe Stand als Satz für den Bereich der Moderation (/admin). `formatTime` macht aus dem
 * Zeitpunkt eine Angabe wie „27. Dezember, 14:05 Uhr“.
 */
export function aiSetupWarnings(formatTime: (at: number) => string): string[] {
  const problem = lastAiSetupProblem();
  if (!problem) return [];
  return [`Die KI funktioniert gerade für niemanden (zuletzt gescheitert ${formatTime(problem.at)}, Modell ${problem.model || "unbekannt"}). ${problem.message}`];
}
