import type { Metadata } from "next";

import { ComposeScreen } from "@/components/compose/compose-screen";
import { type ComposeQuery, composeHref, composeTitle, parseComposeQuery, toReplyTarget } from "@/components/compose/logic";
import { Page } from "@/components/shell/page";
import { limits } from "@/config/site";
import { getViewer, requireViewer, type Viewer } from "@/server/auth/viewer";
import { getPost } from "@/server/posts/queries";
import { listTopicRefs, suggestTopicIds } from "@/server/topics";

type NewThinkleProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Der Beitrag, auf den geantwortet wird – nur, wenn es ihn gibt und er öffentlich ist. */
function findReplyTarget(query: ComposeQuery, viewer: Viewer) {
  const post = query.replyToId ? getPost(query.replyToId, { id: viewer.id, isAdmin: viewer.isAdmin }) : null;
  return post && post.status === "published" ? toReplyTarget(post) : null;
}

/** Der Titel sagt, was man gerade tut: Text, Audio oder Video – oder antworten. */
export async function generateMetadata({ searchParams }: NewThinkleProps): Promise<Metadata> {
  const query = parseComposeQuery(await searchParams);
  const viewer = await getViewer();
  const reply = viewer ? findReplyTarget(query, viewer) !== null : false;
  return {
    title: composeTitle(query.mode, reply),
    description: `Teile einen Gedanken als Thinkle: als Text mit bis zu ${limits.thinkleChars} Zeichen, als Audio oder als Video – auch als Antwort in einem Gespräch.`,
    alternates: { canonical: "/neu" },
    // Eine Seite nur für Mitglieder: nichts für Suchmaschinen.
    robots: { index: false },
  };
}

/**
 * Der Composer als Seite. Adresse: `art=text|audio|video` (Form), `antwort=<id>` (Antwort auf
 * diesen Beitrag; unbekannte oder nicht öffentliche Beiträge werden übergangen), `thema=<slug>`
 * (dieses Thema ist vorausgewählt). Von jeder anderen Seite aus öffnet derselbe Composer als
 * Blatt (<ComposeProvider>); diese Seite ist der Weg ohne JavaScript, im neuen Tab und nach
 * der Anmeldung.
 */
export default async function NewThinklePage({ searchParams }: NewThinkleProps) {
  const query = parseComposeQuery(await searchParams);
  const viewer = await requireViewer(composeHref(query));

  const replyTo = findReplyTarget(query, viewer);
  const topics = listTopicRefs();
  const presetTopicId = !replyTo && query.topicSlug ? (topics.find((topic) => topic.slug === query.topicSlug)?.id ?? null) : null;

  return (
    <Page
      title={replyTo ? "Antworten" : "Thinkle erstellen"}
      titleMode="desktop"
      back={replyTo ? { href: replyTo.href, label: "Zum Gespräch" } : { href: "/", label: "Denkraum" }}
      chrome="sub"
      bleed
      className="page--compose"
    >
      <ComposeScreen
        // Eine andere Absicht in der Adresse beginnt neu; Geschriebenes bleibt über den Besuch gemerkt.
        // Ein anderes Konto beginnt immer neu: Angefangenes gehört dem, der es geschrieben hat.
        key={`${viewer.id}:${query.mode}:${replyTo?.id ?? ""}:${presetTopicId ?? ""}`}
        viewerId={viewer.id}
        initialMode={query.mode}
        topics={topics}
        ownTopicIds={suggestTopicIds(viewer.id, "", 6)}
        replyTo={replyTo}
        replyMissing={Boolean(query.replyToId) && !replyTo}
        presetTopicId={presetTopicId}
      />
    </Page>
  );
}
