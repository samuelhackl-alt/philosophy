import Link from "next/link";

import { loadRepliesPage } from "@/app/_actions/stream";
import { AgentPanel } from "@/components/agent/agent-panel";
import { PostList } from "@/components/post/post-list";
import { LoginPrompt } from "@/components/ui/login-prompt";
import { formatNumber } from "@/lib/format";
import { agentQuota, aiEnabled, getOpenAgentDraft } from "@/server/ai";
import type { Viewer } from "@/server/auth/viewer";
import { type Thread, getThread } from "@/server/posts/queries";
import type { PostView } from "@/server/posts/types";

import { ReplyBar } from "./reply-bar";

type ConversationProps = {
  /** der Beitrag, um den es geht: eine Thinkle, eine Antwort oder ein Essay */
  post: PostView;
  /** wer schaut (`getViewer()`); `null` für Gäste */
  viewer: Pick<Viewer, "id" | "isAdmin" | "displayName" | "avatarVersion"> | null;
  /**
   * Das Gespräch, falls die Seite es schon geladen hat (`getThread(...)`; für einen Essay mit
   * `withoutEssays`). Ohne Angabe lädt das Gespräch die erste Seite der Antworten selbst.
   */
  thread?: Pick<Thread, "replies" | "replyCursor" | "repliesContinued" | "ownReplies" | "replyTotal">;
};

/**
 * Das Gespräch unter einem Beitrag: die direkten Antworten (älteste zuerst; jede ist unter
 * `#beitrag-<id>` erreichbar und lässt sich als eigene Seite öffnen), der KI-Agent (nur für
 * Mitglieder und nur, wenn KI eingerichtet ist) und die Antwortleiste. Gäste sehen statt der
 * Leiste die Einladung zum Konto. Antworten in Form eines Essays (Repliken) erscheinen mit
 * Titel und Lesezeit.
 *
 * Lange Gespräche kommen in Seiten (`REPLY_PAGE_SIZE`): Die Überschrift nennt die Zahl aller
 * Antworten, „Mehr laden“ holt die nächsten. Was die schauende Person gerade selbst geantwortet
 * hat, steht in jedem Fall da – unter „Mehr laden“, bis die Liste es erreicht.
 *
 *   <Conversation post={post} viewer={viewer} />
 *
 * Die Seite, die das Gespräch zeigt, sollte `chrome="sub"` verwenden: am iPhone dockt die
 * Antwortleiste unten an.
 */
export function Conversation({ post, viewer, thread }: ConversationProps) {
  const viewerRef = viewer ? { id: viewer.id, isAdmin: viewer.isAdmin } : null;
  const isEssay = post.kind === "essay";
  // Unter einem Essay stehen Repliken in einer eigenen Liste; das Gespräch zählt und zeigt sie nicht.
  const loaded = thread ?? getThread(post.id, viewerRef, { withoutEssays: isEssay });
  const answers = loaded?.replies ?? [];
  const own = loaded?.ownReplies ?? [];
  const total = Math.max(loaded?.replyTotal ?? 0, answers.length + own.length);
  const open = post.status === "published";
  const guest = !viewer;
  const withAgent = open && viewer !== null && aiEnabled();

  return (
    <section className="conv" id="antworten" aria-labelledby="antworten-titel">
      <header className="conv__head">
        <h2 className="conv__title" id="antworten-titel">
          Antworten {total > 0 ? <span className="num">{formatNumber(total)}</span> : null}
        </h2>
        {total > 1 ? <span className="conv__sort">im Verlauf</span> : null}
      </header>

      {loaded?.repliesContinued ? (
        <p className="conv__where">
          Du bist weiter hinten im Gespräch.{" "}
          <Link className="link" href={`${post.href}#antworten`}>
            Zum Anfang
          </Link>
        </p>
      ) : null}

      {answers.length > 0 ? (
        <PostList
          // Dieselbe Liste über jedes Neuladen hinweg, solange sie gleich beginnt – eine andere Stelle im Gespräch ist eine neue.
          key={`${post.id}:${loaded?.repliesContinued ? answers[0]?.id : ""}`}
          initial={{ posts: answers, nextCursor: loaded?.replyCursor ?? null }}
          loadMore={loadRepliesPage.bind(null, post.id, isEssay)}
          pageHref={`${post.href}#antworten`}
          guest={guest}
          label="Antworten im Verlauf"
          className="conv__list"
          cardClassName="post--answer"
          keepLoaded
          total={total}
          tail={own.length > 0 ? { label: "Zuletzt von dir", posts: own } : undefined}
        />
      ) : (
        <p className="conv__empty">
          {open
            ? guest
              ? "Noch hat niemand geantwortet."
              : post.viewer.isAuthor
                ? "Noch hat niemand geantwortet. Sobald jemand widerspricht oder weiterdenkt, steht es hier."
                : "Noch hat niemand geantwortet. Der erste Widerspruch oder der nächste Gedanke kann von dir kommen."
            : "Zu diesem Beitrag gibt es keine Antworten."}
        </p>
      )}

      {withAgent && viewer ? <AgentPanel postId={post.id} initialDraft={getOpenAgentDraft(viewer.id, post.id)} initialQuota={agentQuota(viewer.id)} approverName={viewer.displayName} /> : null}

      {!open ? null : viewer ? (
        <ReplyBar postId={post.id} toName={post.author.displayName} toEssay={isEssay} viewer={{ id: viewer.id, displayName: viewer.displayName, avatarVersion: viewer.avatarVersion }} />
      ) : (
        <LoginPrompt
          compact
          as="h3"
          next={post.href}
          title="Antworte mit."
          text="Mit einem Konto kannst du antworten – als Text, Audio, Video oder mit einer Replik –, Resonanz geben und Köpfen folgen."
          className="conv__guest"
        />
      )}
    </section>
  );
}
