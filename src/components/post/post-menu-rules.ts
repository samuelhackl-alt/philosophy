import { formatNumber } from "@/lib/format";
import type { PostView } from "@/server/posts/types";

/**
 * Regeln rund um das Menü „Mehr“ und die Einzelansicht eines Beitrags – ohne Oberfläche, damit
 * sie sich für sich prüfen lassen (tests/unit/gespraech.test.ts).
 */

type PostShape = Pick<PostView, "kind" | "isReply" | "agentRole">;

export type PostNoun = {
  /** „Thinkle“, „Antwort“, „Replik“, „Essay“, „KI-Beitrag“ */
  label: string;
  /** mit Artikel am Satzanfang: „Die Thinkle“ */
  capital: string;
  /** nach „zu“: „dieser Thinkle“ */
  dative: string;
  /** nach „um“: „diese Thinkle“ */
  accusative: string;
};

/** Wie ein Beitrag in Sätzen heißt („Die Antwort löschen?“, „Mehr zu diesem Essay“). */
export function postNoun(post: PostShape): PostNoun {
  if (post.agentRole) return { label: "KI-Beitrag", capital: "Der KI-Beitrag", dative: "diesem KI-Beitrag", accusative: "diesen KI-Beitrag" };
  if (post.kind === "essay") {
    return post.isReply ? { label: "Replik", capital: "Die Replik", dative: "dieser Replik", accusative: "diese Replik" } : { label: "Essay", capital: "Der Essay", dative: "diesem Essay", accusative: "diesen Essay" };
  }
  if (post.isReply) return { label: "Antwort", capital: "Die Antwort", dative: "dieser Antwort", accusative: "diese Antwort" };
  return { label: "Thinkle", capital: "Die Thinkle", dative: "dieser Thinkle", accusative: "diese Thinkle" };
}

/** Die Meldung nach dem Löschen – ein ganzer Satz: „Die Thinkle ist gelöscht.“ */
export function deletedMessage(post: PostShape): string {
  return `${postNoun(post).capital} ist gelöscht.`;
}

/** „Zum Essay ausbauen“ gibt es nur für eine eigene Thinkle, die keine Antwort und kein KI-Beitrag ist. */
export function canExpandToEssay(post: PostShape): boolean {
  return post.kind !== "essay" && !post.isReply && !post.agentRole;
}

/**
 * Wohin es nach dem Löschen geht. Steht man auf der Seite des gelöschten Beitrags, führt der Weg
 * zum Beitrag davor (bei einer Antwort) oder in den Denkraum; überall sonst bleibt man, wo man
 * ist (`null`: die Seite wird nur neu geladen).
 */
export function afterDeleteHref(post: Pick<PostView, "id" | "href" | "replyToId" | "rootId">, pathname: string): string | null {
  const onOwnPage = pathname === post.href || pathname === `/t/${post.id}`;
  if (!onOwnPage) return null;
  const parent = post.replyToId ?? (post.rootId && post.rootId !== post.id ? post.rootId : null);
  return parent ? `/t/${parent}` : "/";
}

/**
 * Titel einer Einzelansicht für den Browser-Tab und Suchmaschinen: der Anfang des Gedankens in
 * Anführungszeichen, sonst die Art der Aufnahme.
 */
export function postTitle(post: Pick<PostView, "kind" | "body" | "isReply" | "agentRole"> & { author: { displayName: string } }, excerptOf: (text: string, max: number) => string): string {
  const start = excerptOf(post.body, 60);
  if (post.agentRole) return start ? `KI-Agent: „${start}“ – freigegeben von ${post.author.displayName}` : `KI-Beitrag, freigegeben von ${post.author.displayName}`;
  if (start) return `„${start}“ – ${post.author.displayName}`;
  const media = post.kind === "audio" ? "Audio" : post.kind === "video" ? "Video" : null;
  const what = post.isReply ? (media ? `Antwort als ${media}` : "Antwort") : (media ?? "Thinkle");
  return `${what} von ${post.author.displayName}`;
}

/** Zeichen, die noch frei sind – gezeigt wird die Zahl erst nahe der Grenze. */
export function remainingChars(used: number, limit: number): { left: number; show: boolean; over: boolean } {
  const left = limit - used;
  return { left, show: left <= Math.max(20, Math.round(limit * 0.15)), over: left < 0 };
}

/**
 * Name des Knopfs „Resonanz“ für Screenreader und Sprachsteuerung: zuerst, was er tut, dann der
 * Stand. Was sichtbar auf dem Knopf steht („8 Resonanz“), kommt darin Wort für Wort vor – wer es
 * ausspricht, trifft den Knopf.
 */
export function resonanceName(given: boolean, count: number): string {
  return given ? `Resonanz zurücknehmen. Jetzt ${formatNumber(count)} Resonanz.` : `Resonanz geben. Bisher ${formatNumber(count)} Resonanz.`;
}
