/**
 * Was gelten muss, damit ein Essay veröffentlicht werden kann. Die Regeln stehen hier, damit der
 * Editor sie schon beim Schreiben zeigen kann; der Server prüft beim Veröffentlichen dieselben.
 */
import { limits } from "@/config/site";
import { formatNumber } from "@/lib/format";
import { cleanLine, countChars } from "@/lib/text";

import { countDocWords, footnoteTexts } from "./doc";
import type { EssayDoc } from "./types";

export const ESSAY_TITLE_MIN_CHARS = 3;

export type EssayPublishIssue = {
  /** worauf sich die Regel bezieht – damit der Editor die Meldung am richtigen Feld zeigen kann */
  field: "title" | "subtitle" | "text" | "topics" | "footnotes";
  message: string;
};

export type EssayPublishInput = { title: string; subtitle: string; doc: EssayDoc; topicCount: number };

/** Alle verletzten Regeln auf einmal, in der Reihenfolge der Felder im Editor. Leer = bereit. */
export function essayPublishIssues(input: EssayPublishInput): EssayPublishIssue[] {
  const issues: EssayPublishIssue[] = [];

  const titleLength = countChars(cleanLine(input.title));
  if (titleLength < ESSAY_TITLE_MIN_CHARS) {
    issues.push({ field: "title", message: `Gib dem Essay einen Titel mit mindestens ${ESSAY_TITLE_MIN_CHARS} Zeichen.` });
  } else if (titleLength > limits.essayTitleChars) {
    issues.push({ field: "title", message: `Der Titel hat höchstens ${limits.essayTitleChars} Zeichen. Kürze ihn um ${formatNumber(titleLength - limits.essayTitleChars)}.` });
  }

  const subtitleLength = countChars(cleanLine(input.subtitle));
  if (subtitleLength > limits.essaySubtitleChars) {
    issues.push({ field: "subtitle", message: `Der Untertitel hat höchstens ${limits.essaySubtitleChars} Zeichen. Kürze ihn um ${formatNumber(subtitleLength - limits.essaySubtitleChars)}.` });
  }

  const words = countDocWords(input.doc);
  if (words < limits.essayMinWords) {
    issues.push({
      field: "text",
      message:
        words === 0
          ? `Ein Essay hat mindestens ${limits.essayMinWords} Wörter. Bisher steht hier noch kein Text.`
          : `Ein Essay hat mindestens ${limits.essayMinWords} Wörter. Bisher: ${formatNumber(words)}. Für kürzere Gedanken gibt es Thinkles.`,
    });
  }

  if (footnoteTexts(input.doc).some((text) => text.length === 0)) {
    issues.push({ field: "footnotes", message: "Eine Fußnote ist noch leer. Füll sie aus oder entferne sie." });
  }

  if (input.topicCount < 1) {
    issues.push({ field: "topics", message: `Wähle mindestens ein Thema (höchstens ${limits.topicsPerPost}), damit der Essay gefunden wird.` });
  } else if (input.topicCount > limits.topicsPerPost) {
    issues.push({ field: "topics", message: `Wähle höchstens ${limits.topicsPerPost} Themen.` });
  }

  return issues;
}
