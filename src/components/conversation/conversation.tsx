import { AgentPanel } from "@/components/agent/agent-panel";
import { PostCard } from "@/components/post/post-card";
import { LoginPrompt } from "@/components/ui/login-prompt";
import { formatNumber } from "@/lib/format";
import { agentQuota, aiEnabled, getOpenAgentDraft } from "@/server/ai";
import type { Viewer } from "@/server/auth/viewer";
import { getThread } from "@/server/posts/queries";
import type { PostView } from "@/server/posts/types";

import { ReplyBar } from "./reply-bar";

type ConversationProps = {
  /** der Beitrag, um den es geht: eine Thinkle, eine Antwort oder ein Essay */
  post: PostView;
  /** wer schaut (`getViewer()`); `null` für Gäste */
  viewer: Pick<Viewer, "id" | "isAdmin" | "displayName" | "avatarVersion"> | null;
  /**
   * Die direkten Antworten, falls die Seite sie schon geladen hat (`getThread(...).replies`).
   * Ohne Angabe lädt das Gespräch sie selbst.
   */
  replies?: PostView[];
};

/**
 * Das Gespräch unter einem Beitrag: die direkten Antworten (älteste zuerst; jede ist unter
 * `#beitrag-<id>` erreichbar und lässt sich als eigene Seite öffnen), der KI-Agent (nur für
 * Mitglieder und nur, wenn KI eingerichtet ist) und die Antwortleiste. Gäste sehen statt der
 * Leiste die Einladung zum Konto. Antworten in Form eines Essays (Repliken) erscheinen mit
 * Titel und Lesezeit.
 *
 *   <Conversation post={post} viewer={viewer} />
 *
 * Die Seite, die das Gespräch zeigt, sollte `chrome="sub"` verwenden: am iPhone dockt die
 * Antwortleiste unten an.
 */
export function Conversation({ post, viewer, replies }: ConversationProps) {
  const viewerRef = viewer ? { id: viewer.id, isAdmin: viewer.isAdmin } : null;
  const answers = replies ?? getThread(post.id, viewerRef)?.replies ?? [];
  const open = post.status === "published";
  const guest = !viewer;
  const isEssay = post.kind === "essay";
  const withAgent = open && viewer !== null && aiEnabled();

  return (
    <section className="conv" id="antworten" aria-labelledby="antworten-titel">
      <header className="conv__head">
        <h2 className="conv__title" id="antworten-titel">
          Antworten {answers.length > 0 ? <span className="num">{formatNumber(answers.length)}</span> : null}
        </h2>
        {answers.length > 1 ? <span className="conv__sort">im Verlauf</span> : null}
      </header>

      {answers.length > 0 ? (
        <div className="conv__list">
          {answers.map((answer) => (
            <PostCard key={answer.id} post={answer} guest={guest} className="post--answer" />
          ))}
        </div>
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
