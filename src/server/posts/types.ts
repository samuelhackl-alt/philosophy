import type { AgentRole } from "@/config/site";
import type { Media, PostKind, PostStatus } from "@/db/schema";

/** So sieht die Oberfläche ein Mitglied als Verfasserin oder Verfasser. */
export type AuthorView = {
  id: string;
  username: string;
  displayName: string;
  tagline: string;
  avatarVersion: number | null;
  isDemo: boolean;
};

export type TopicRef = { id: string; slug: string; name: string; hue: number };

export type MediaView = {
  id: string;
  kind: "audio" | "video";
  durationMs: number;
  width: number | null;
  height: number | null;
  /** Lautstärkeverlauf 0–1 für die Wellenform */
  peaks: number[] | null;
  hasPoster: boolean;
  status: Media["status"];
};

export type EssayRef = { slug: string | null; title: string; subtitle: string; readingMinutes: number };

/**
 * Ein Beitrag, fertig für die Anzeige – überall dieselbe Form: im Strom, als Blase, im Gespräch,
 * im Profil und in der Suche.
 */
export type PostView = {
  id: string;
  kind: PostKind;
  status: PostStatus;
  /** Text der Thinkle, Beschreibung der Aufnahme oder Auszug des Essays */
  body: string;
  author: AuthorView;
  topics: TopicRef[];
  media: MediaView | null;
  /** nur bei kind === "essay" */
  essay: EssayRef | null;
  isReply: boolean;
  replyToId: string | null;
  rootId: string | null;
  originId: string | null;
  /** gesetzt bei KI-Beiträgen; `author` ist dann das Mitglied, das freigegeben hat */
  agentRole: AgentRole | null;
  publishedAt: number;
  resonanceCount: number;
  replyCount: number;
  viewer: { resonated: boolean; bookmarked: boolean; isAuthor: boolean };
  /** Adresse der Einzelansicht: /t/<id> oder /essay/<slug> */
  href: string;
  /** Grund der Ausblendung; nur gefüllt, wenn status === "hidden" */
  hiddenReason: string | null;
  isDemo: boolean;
};

export type StreamTab = "fuer-dich" | "neu" | "resonanz";

export type PostPage = { posts: PostView[]; nextCursor: string | null };

/** Wer eine Abfrage stellt. `null` = Gast. */
export type ViewerRef = { id: string; isAdmin: boolean } | null;
