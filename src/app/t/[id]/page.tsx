import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { TopicBubbles } from "@/components/bubbles/topic-bubbles";
import { Conversation } from "@/components/conversation/conversation";
import { ThoughtLens } from "@/components/conversation/thought-lens";
import { AudioPlayer } from "@/components/media/audio-player";
import { VideoPlayer } from "@/components/media/video-player";
import { EssayMini } from "@/components/post/essay-mini";
import { PostActions } from "@/components/post/post-actions";
import { StatusNote, ThoughtText } from "@/components/post/post-card";
import { PostMenu } from "@/components/post/post-menu";
import { postNoun, postTitle } from "@/components/post/post-menu-rules";
import { Rings } from "@/components/post/rings";
import { Page, SideBlock } from "@/components/shell/page";
import { HereCount } from "@/components/shell/presence";
import { FollowButton } from "@/components/social/follow-button";
import { PersonRow } from "@/components/social/person-row";
import { first, parseCursor } from "@/components/topic/logic";
import { Avatar } from "@/components/ui/avatar";
import { DemoBadge, KiBadge } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { TopicList, topicHue } from "@/components/ui/topic";
import { agentRoleLabels, site } from "@/config/site";
import { formatDateTime, formatReadingTime, isoDate, relativeTime } from "@/lib/format";
import { countChars, excerpt, splitLinks } from "@/lib/text";
import { openGraphBase } from "@/lib/share";
import { getViewer } from "@/server/auth/viewer";
import { getEssayExpandedFrom } from "@/server/essays";
import { isFollowing, suggestPeople } from "@/server/people";
import { getThread } from "@/server/posts/queries";
import type { PostView } from "@/server/posts/types";
import { listTopics } from "@/server/topics";

type ThinklePageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Bis zu dieser Länge (und ohne Links oder Absätze) steht ein Gedanke in der großen Blase. */
const BUBBLE_CHARS = 160;

/**
 * Beitrag und Gespräch – einmal je Anfrage, für Metadaten und Seite. `cursor` (aus `?vor=`): die
 * Antworten ab dort statt der ersten Seite; so funktioniert „Mehr laden“ auch ohne Skript.
 */
const loadThread = cache(async (id: string, cursor: string | null) => {
  const viewer = await getViewer();
  // Kennungen sind kurz; alles andere kann kein Beitrag sein.
  const thread = id.length <= 40 ? getThread(id, viewer ? { id: viewer.id, isAdmin: viewer.isAdmin } : null, { replyCursor: cursor }) : null;
  return { viewer, thread };
});

export async function generateMetadata({ params, searchParams }: ThinklePageProps): Promise<Metadata> {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { thread } = await loadThread(id, parseCursor(first(query.vor)));
  if (!thread) return { title: "Nicht gefunden", robots: { index: false, follow: false } };
  const { post } = thread;
  if (post.kind === "essay") return { title: post.essay?.title ?? "Essay", alternates: { canonical: post.href } };

  const title = postTitle(post, excerpt);
  const noun = postNoun(post).label;
  const description = post.body
    ? excerpt(post.body, 180)
    : `${noun} von ${post.author.displayName} auf ${site.name}${post.topics.length > 0 ? ` – zu ${post.topics.map((topic) => topic.name).join(", ")}` : ""}.`;
  const isPublic = post.status === "published";
  return {
    title,
    description,
    alternates: { canonical: `/t/${post.id}` },
    robots: isPublic ? undefined : { index: false, follow: false },
    openGraph: isPublic ? { ...openGraphBase, type: "article", title, description, url: `/t/${post.id}`, publishedTime: isoDate(post.publishedAt), authors: [post.author.displayName] } : undefined,
  };
}

/** Ein Beitrag weiter oben im Gespräch: kompakt, führt zu seiner eigenen Seite. */
function Ancestor({ post }: { post: PostView }) {
  const what = post.kind === "essay" ? (post.essay?.title ?? "Essay") : post.body ? excerpt(post.body, 200) : post.kind === "audio" ? "Audio" : "Video";
  const kindIcon = post.kind === "essay" ? "essay" : post.kind === "audio" ? "mic" : post.kind === "video" ? "video" : null;
  return (
    <li className="ancestor" style={post.topics[0] ? topicHue(post.topics[0].hue) : undefined}>
      <Link className="ancestor__link" href={post.href}>
        {post.agentRole ? <KiBadge /> : <Avatar name={post.author.displayName} userId={post.author.id} avatarVersion={post.author.avatarVersion} size={28} />}
        <span className="ancestor__body">
          <span className="ancestor__who">
            {post.agentRole ? `KI-Agent · ${agentRoleLabels[post.agentRole].name}, freigegeben von ${post.author.displayName}` : post.author.displayName}
            <span className="ancestor__when"> · {relativeTime(post.publishedAt)}</span>
          </span>
          <span className={cx("ancestor__text", post.agentRole && "ancestor__text--ki", post.kind === "essay" && "ancestor__text--essay")}>
            {kindIcon ? <Icon name={kindIcon} size="xs" /> : null}
            {what}
            {post.kind === "essay" && post.essay ? <span className="ancestor__when"> · {formatReadingTime(post.essay.readingMinutes)}</span> : null}
          </span>
        </span>
      </Link>
    </li>
  );
}

/**
 * Eine Thinkle mit ihrem Gespräch: oben – wenn sie eine Antwort ist – der Weg dorthin, dann der
 * Gedanke selbst (groß, in der Serife; eine Aufnahme mit ihrem Abspieler; ein KI-Beitrag eckig
 * und in Mono), darunter die Antworten, der KI-Agent und die Antwortleiste.
 */
export default async function ThinklePage({ params, searchParams }: ThinklePageProps) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { viewer, thread } = await loadThread(id, parseCursor(first(query.vor)));
  if (!thread) notFound();
  const { post, ancestors, parentRemoved, parentHidden, root } = thread;
  // Essays haben ihre eigene Leseansicht (Entwürfe ihren Editor).
  if (post.kind === "essay") redirect(post.href);

  const guest = !viewer;
  const viewerRef = viewer ? { id: viewer.id, isAdmin: viewer.isAdmin } : null;
  const live = post.status === "published";
  const noun = postNoun(post);
  const profile = `/koepfe/${post.author.username}`;
  const follows = viewer && !post.viewer.isAuthor ? isFollowing(viewer.id, post.author.id) : false;
  const grown = getEssayExpandedFrom(post.id, viewerRef);
  const hue = post.topics[0] ? topicHue(post.topics[0].hue) : undefined;

  // Der Weg zu dieser Antwort. Fehlt ein Glied, steht dort ein Hinweis statt des Beitrags.
  const firstKnown = ancestors[0] ?? post;
  const gapAtTop = firstKnown.isReply && firstKnown.replyToId === null;
  const path = root ? [root, ...ancestors] : ancestors;
  const parent = ancestors[ancestors.length - 1] ?? root;
  const back = parent ? { href: parent.href, label: "Gespräch" } : { href: "/", label: "Denkraum" };

  const hasLinks = splitLinks(post.body).some((part) => part.type === "link");
  const inBubble = post.kind === "text" && !post.agentRole && post.body.length > 0 && !hasLinks && !post.body.includes("\n") && countChars(post.body) <= BUBBLE_CHARS;

  const postTopicIds = new Set(post.topics.map((topic) => topic.id));
  const topics = post.topics.length > 0 ? listTopics(viewer?.id ?? null).filter((topic) => postTopicIds.has(topic.id)) : [];
  const people = suggestPeople(viewer?.id ?? null, 3).filter((person) => person.id !== post.author.id);

  const heading = post.agentRole ? `Beitrag eines KI-Agenten (${agentRoleLabels[post.agentRole].name}), freigegeben von ${post.author.displayName}` : `${noun.label} von ${post.author.displayName}`;

  return (
    <Page
      title={heading}
      titleMode="hidden"
      back={back}
      backTools={<PostMenu post={post} guest={guest} />}
      chrome="sub"
      className="page--thinkle"
      asideOn="desktop"
      asideLabel={`Rund um ${noun.accusative}`}
      aside={
        topics.length > 0 || grown || people.length > 0 ? (
          <div className="threadside">
            {topics.length > 0 ? (
              <SideBlock title={topics.length === 1 ? "Thema" : "Themen"}>
                <TopicBubbles topics={topics} size="m" counts label="Themen dieses Beitrags" />
              </SideBlock>
            ) : null}
            {grown ? (
              <SideBlock title={grown.status === "published" ? "Aus dieser Thinkle geworden" : "Dein Essay dazu (Entwurf)"}>
                <EssayMini post={grown} />
              </SideBlock>
            ) : null}
            {people.length > 0 ? (
              <SideBlock title="Köpfe mit ähnlichen Themen">
                <ul>
                  {people.map((person) => (
                    <PersonRow key={person.id} person={person} guest={guest} />
                  ))}
                </ul>
              </SideBlock>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {path.length > 0 || parentRemoved || parentHidden || gapAtTop ? (
        <nav className="ancestors" aria-label="Worauf dieser Beitrag antwortet">
          <ol>
            {(gapAtTop || parentHidden) && !root ? (
              <li className="ancestor ancestor--gone">
                <Icon name="verborgen" size="s" />
                {/* Den Beitrag gibt es noch, er ist nur nicht zu sehen: kein Grund, kein Name. */}
                <span>{gapAtTop ? "Der ursprüngliche Beitrag wurde entfernt." : "Antwort auf einen Beitrag, der nicht mehr zu sehen ist."}</span>
              </li>
            ) : null}
            {root ? <Ancestor post={root} /> : null}
            {root ? (
              <li className="ancestor ancestor--gone">
                <Icon name="verborgen" size="s" />
                <span>{parentHidden ? "Ein Beitrag dazwischen ist nicht mehr zu sehen." : "Ein Beitrag dazwischen wurde entfernt."}</span>
              </li>
            ) : null}
            {ancestors.map((ancestor) => (
              <Ancestor key={ancestor.id} post={ancestor} />
            ))}
          </ol>
        </nav>
      ) : null}

      <article className={cx("root", `root--${post.agentRole ? "ki" : post.kind}`, !live && "root--muted")} id={`beitrag-${post.id}`} style={hue} aria-label={heading}>
        <header className="root__head">
          <Link className="root__who" href={profile}>
            <Avatar name={post.author.displayName} userId={post.author.id} avatarVersion={post.author.avatarVersion} size={40} />
            <span className="root__id">
              <span className="root__name">{post.author.displayName}</span>
              {post.agentRole ? <span className="root__bio root__bio--ok">hat diesen KI-Beitrag freigegeben</span> : post.author.tagline ? <span className="root__bio">{post.author.tagline}</span> : null}
            </span>
          </Link>
          {post.author.isDemo ? <DemoBadge /> : null}
          {post.viewer.isAuthor ? null : <FollowButton userId={post.author.id} name={post.author.displayName} following={follows} guest={guest} anchor={`beitrag-${post.id}`} />}
        </header>

        <StatusNote post={post} />

        {post.agentRole ? (
          <div className="ki ki--root">
            <header className="ki__head">
              <KiBadge />
              <span className="ki__role">KI-Agent · {agentRoleLabels[post.agentRole].name}</span>
            </header>
            <p className="ki__text">
              <ThoughtText text={post.body} />
            </p>
            <p className="ki__ok">
              <Icon name="check" />
              <span>
                freigegeben von{" "}
                <Link className="ki__by" href={profile}>
                  <b>{post.author.displayName}</b>
                </Link>
              </span>
            </p>
          </div>
        ) : (
          <>
            {post.kind === "audio" && post.media ? <AudioPlayer media={post.media} description={post.body || `Audio von ${post.author.displayName}`} /> : null}
            {post.kind === "video" && post.media ? <VideoPlayer media={post.media} description={post.body || `Video von ${post.author.displayName}`} /> : null}
            {inBubble ? (
              <ThoughtLens text={post.body} />
            ) : post.body ? (
              <p className={cx("thought", "root__thought", post.kind !== "text" && "root__thought--caption")}>
                <ThoughtText text={post.body} />
              </p>
            ) : null}
          </>
        )}

        <div className="root__meta">
          <time dateTime={isoDate(post.publishedAt)} title={formatDateTime(post.publishedAt)}>
            {formatDateTime(post.publishedAt)}
          </time>
          <TopicList topics={post.topics} />
          <HereCount postId={post.id} />
        </div>

        {live ? <PostActions post={post} guest={guest} layout="grid" /> : null}

        {grown ? (
          <Link className="grew" href={grown.href} style={grown.topics[0] ? topicHue(grown.topics[0].hue) : hue}>
            <span className="grew__cover">
              <Rings seed={grown.essay?.slug ?? grown.id} width={30} height={40} k={9} cx={0.92} cy={0.1} />
            </span>
            <span className="grew__text">
              {grown.status === "published" ? "Aus dieser Thinkle ist ein Essay geworden" : "Du baust diese Thinkle zu einem Essay aus (Entwurf)"}
              <b>{grown.essay?.title || "Ohne Titel"}</b>
            </span>
            <Icon name="pfeil" />
          </Link>
        ) : null}
      </article>

      <Conversation post={post} viewer={viewer} thread={thread} />
    </Page>
  );
}
