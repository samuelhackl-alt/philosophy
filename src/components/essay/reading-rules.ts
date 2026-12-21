/**
 * Regeln der Leseansicht, ohne Browser und ohne Server: Lesefortschritt, der Abschnitt, der
 * gerade gelesen wird, die Beschreibung für Suchmaschinen und der JSON-LD-Block.
 */
import { excerpt } from "@/lib/text";
import type { PostView } from "@/server/posts/types";

/**
 * Wie weit der Text gelesen ist (0–1). Maß ist die Unterkante des Fensters: Am Anfang des Textes
 * steht 0, und 1 ist erreicht, sobald das Ende des Textes im Fenster erscheint.
 *
 * @param top     Oberkante des Textes relativ zum Fenster (`getBoundingClientRect().top`)
 * @param height  Höhe des Textes
 * @param viewport Höhe des Fensters
 */
export function readingProgress(top: number, height: number, viewport: number): number {
  if (!Number.isFinite(top) || !Number.isFinite(height) || !Number.isFinite(viewport) || height <= 0) return 0;
  // Passt der Text ganz ins Fenster, gibt es nichts zu durchlaufen: gelesen ist er, sobald er oben anstößt.
  const distance = Math.max(1, height - viewport);
  return Math.min(1, Math.max(0, -top / distance));
}

/**
 * Welcher Abschnitt gerade gelesen wird: der letzte, dessen Überschrift die Leselinie erreicht
 * oder überschritten hat. `-1`, solange noch keine Überschrift so weit oben ist.
 *
 * @param tops Oberkanten der Überschriften relativ zum Fenster, in Lesereihenfolge
 * @param line Leselinie relativ zum Fenster (einige Pixel unter dem oberen Rand)
 */
export function currentSectionIndex(tops: number[], line: number): number {
  let current = -1;
  for (let index = 0; index < tops.length; index++) {
    const top = tops[index];
    if (top === undefined || !Number.isFinite(top)) continue;
    if (top <= line) current = index;
    else break;
  }
  return current;
}

/** Beschreibung für Suchmaschinen und Vorschauen: der Untertitel, sonst der Anfang des Textes. */
export function essayDescription(post: Pick<PostView, "body" | "essay" | "author">, siteName: string): string {
  const subtitle = post.essay?.subtitle.trim() ?? "";
  const start = excerpt(post.body, 180);
  if (subtitle && start) return excerpt(`${subtitle} – ${start}`, 200);
  return subtitle || start || `Essay von ${post.author.displayName} auf ${siteName}.`;
}

export type ArticleJsonLdInput = {
  /** vollständige Adresse der Leseansicht */
  url: string;
  title: string;
  description: string;
  authorName: string;
  /** vollständige Adresse des Profils */
  authorUrl: string;
  publishedAt: number;
  revisedAt: number | null;
  wordCount: number;
  topics: string[];
  siteName: string;
  /** vollständige Adresse der Plattform */
  siteUrl: string;
};

/** Der Essay als schema.org-Artikel. */
export function articleJsonLd(input: ArticleJsonLdInput): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    mainEntityOfPage: { "@type": "WebPage", "@id": input.url },
    url: input.url,
    headline: excerpt(input.title, 110),
    description: input.description,
    inLanguage: "de",
    datePublished: new Date(input.publishedAt).toISOString(),
    dateModified: new Date(input.revisedAt ?? input.publishedAt).toISOString(),
    wordCount: input.wordCount,
    ...(input.topics.length > 0 ? { articleSection: input.topics[0], keywords: input.topics.join(", ") } : {}),
    author: { "@type": "Person", name: input.authorName, url: input.authorUrl },
    publisher: { "@type": "Organization", name: input.siteName, url: input.siteUrl },
  };
}

const JSON_ESCAPES: Record<string, string> = { "<": "\\u003c", ">": "\\u003e", "&": "\\u0026", "\u2028": "\\u2028", "\u2029": "\\u2029" };

/**
 * JSON für einen <script type="application/ld+json">-Block. „<“ (und „>“, „&“, die beiden
 * Zeilentrenner) werden als Unicode-Folge geschrieben: so kann kein Titel den Block mit
 * „</script>“ vorzeitig schließen. Der Inhalt bleibt dasselbe JSON.
 */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (char) => JSON_ESCAPES[char] ?? char);
}

/** Worauf eine Replik antwortet, in einer Zeile: Titel des Essays oder der Anfang der Thinkle. */
export function replyTargetLabel(target: Pick<PostView, "kind" | "body" | "essay" | "agentRole">): string {
  if (target.kind === "essay") return target.essay?.title.trim() || "einen Essay";
  const text = excerpt(target.body, 90);
  if (text) return `„${text}“`;
  if (target.kind === "audio") return "ein Audio";
  if (target.kind === "video") return "ein Video";
  return "eine Thinkle";
}
