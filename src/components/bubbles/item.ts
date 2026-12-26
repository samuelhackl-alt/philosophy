/**
 * Was das Blasenfeld von einem Beitrag braucht – eine kleine, flache Form, die vom Server an
 * den Browser geht (das Feld selbst läuft im Browser).
 */
import { formatDuration, formatNumber, plural, spokenDuration } from "@/lib/format";
import { posterUrl } from "@/lib/media/urls";
import { excerpt } from "@/lib/text";
import type { PostView } from "@/server/posts/types";

import type { BubbleKind } from "./layout";

export type BubbleItem = {
  id: string;
  href: string;
  kind: Exclude<BubbleKind, "invite">;
  /** kurzer Name in der Blase: „H. Brandt“ */
  who: string;
  /** der Gedanke, die Beschreibung der Aufnahme oder der Titel des Essays */
  text: string;
  /** vollständige Beschriftung für Screenreader */
  label: string;
  /** Farbton des ersten Themas; null = ohne Thema (Grundton) */
  hue: number | null;
  resonance: number;
  /** Zeile unter dem Namen: Dauer der Aufnahme oder Lesezeit */
  mediaLabel: string | null;
  /** Lautstärkeverlauf (Audio) für die kleine Wellenform */
  peaks: number[] | null;
  /** Standbild (Video) */
  poster: string | null;
};

/** „Helene Brandt“ → „H. Brandt“; ein einzelner Name bleibt, wie er ist. */
export function shortName(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? "";
  const initial = Array.from(parts[0]!)[0] ?? "";
  return `${initial}. ${parts[parts.length - 1]}`;
}

const KIND_WORD: Record<BubbleItem["kind"], string> = { text: "Thinkle", audio: "Audio", video: "Video", essay: "Essay" };

function bubbleText(post: PostView): string {
  if (post.kind === "essay" && post.essay) return post.essay.title;
  return post.body.replace(/\s+/g, " ").trim();
}

/**
 * Beschriftung einer Blase: wer, was, der Anfang des Gedankens, die Resonanz –
 * „Emil Varga, Audio, 1 Minute 42 Sekunden: Über das Zögern. 96 Resonanz, 4 Antworten.“
 */
export function bubbleLabel(post: PostView): string {
  const kind = post.kind;
  let what = KIND_WORD[kind];
  if ((kind === "audio" || kind === "video") && post.media && post.media.durationMs > 0) what += `, ${spokenDuration(post.media.durationMs)}`;
  if (kind === "essay" && post.essay) what += `, ${plural(post.essay.readingMinutes, "Minute", "Minuten")} Lesezeit`;
  const text = excerpt(bubbleText(post), 160);
  const closed = /[.!?…“"]$/.test(text) ? text : `${text}.`;
  const counts = [`${formatNumber(post.resonanceCount)} Resonanz`];
  if (post.replyCount > 0) counts.push(plural(post.replyCount, "Antwort", "Antworten"));
  return `${post.author.displayName}, ${what}${text ? `: ${closed}` : "."} ${counts.join(", ")}.`;
}

export function toBubbleItem(post: PostView): BubbleItem {
  const media = post.media;
  return {
    id: post.id,
    href: post.href,
    kind: post.kind,
    who: shortName(post.author.displayName),
    text: bubbleText(post),
    label: bubbleLabel(post),
    hue: post.topics[0]?.hue ?? null,
    resonance: post.resonanceCount,
    mediaLabel:
      post.kind === "essay" && post.essay
        ? `${post.essay.readingMinutes}\u00a0Min.`
        : (post.kind === "audio" || post.kind === "video") && media
          ? formatDuration(media.durationMs)
          : null,
    peaks: post.kind === "audio" && media?.peaks?.length ? media.peaks : null,
    poster: post.kind === "video" && media?.hasPoster ? posterUrl(media.id) : null,
  };
}

/** Die Blasen zu einer Liste von Beiträgen (höchstens `max`; das Feld zeigt, was Platz hat). */
export function toBubbleItems(posts: PostView[], max = 14): BubbleItem[] {
  return posts.slice(0, max).map(toBubbleItem);
}
