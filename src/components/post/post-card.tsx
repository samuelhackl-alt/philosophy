import Link from "next/link";
import type { ReactNode } from "react";

import { AudioPlayer } from "@/components/media/audio-player";
import { VideoPlayer } from "@/components/media/video-player";
import { Avatar } from "@/components/ui/avatar";
import { Badge, DemoBadge, KiBadge } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icon";
import { TopicList, topicHue } from "@/components/ui/topic";
import { agentRoleLabels } from "@/config/site";
import { cardTime, formatDateTime, formatReadingTime, isoDate } from "@/lib/format";
import { splitLinks } from "@/lib/text";
import type { PostView } from "@/server/posts/types";

import { PostActions } from "./post-actions";
import { PostMenu } from "./post-menu";
import { Rings } from "./rings";

type PostCardProps = {
  post: PostView;
  /** true für Gäste: Resonanz und Bibliothek öffnen die Einladung zum Konto */
  guest?: boolean;
  className?: string;
};

/** Der Text eines Beitrags; Internetadressen darin werden zu Links. */
export function ThoughtText({ text }: { text: string }): ReactNode {
  return splitLinks(text).map((part, index) =>
    part.type === "link" ? (
      <a key={index} href={part.value} target="_blank" rel="noopener noreferrer nofollow ugc">
        {part.value.replace(/^https?:\/\//, "")}
      </a>
    ) : (
      part.value
    ),
  );
}

/**
 * Zeitangabe im Kopf einer Karte, wie „vor 12 Min.“; ein früheres Jahr steht kurz da („23.11.2025“), das
 * lange Datum im title. Der Text entsteht auf dem Server; lädt der Browser später Beiträge nach, darf
 * seine Uhr ein paar Sekunden weiter sein – darum ohne Abgleich-Warnung.
 */
export function PostTime({ timestamp }: { timestamp: number }) {
  return (
    <time dateTime={isoDate(timestamp)} title={formatDateTime(timestamp)} suppressHydrationWarning>
      {cardTime(timestamp)}
    </time>
  );
}

/** Was rechts im Kopf steht: Art der Aufnahme, „Antwort“ oder „Replik“. */
function kindMark(post: PostView): { icon: IconName; label: string } | null {
  if (post.kind === "essay") return post.isReply ? { icon: "essay", label: "Replik" } : null;
  const media = post.kind === "audio" ? "Audio" : post.kind === "video" ? "Video" : null;
  if (post.isReply) return { icon: "antwort", label: media ? `Antwort · ${media}` : "Antwort" };
  if (post.kind === "audio") return { icon: "mic", label: "Audio" };
  if (post.kind === "video") return { icon: "video", label: "Video" };
  return null;
}

function articleLabel(post: PostView): string {
  const what = post.kind === "essay" ? (post.isReply ? "Replik" : "Essay") : post.isReply ? "Antwort" : post.kind === "audio" ? "Audio" : post.kind === "video" ? "Video" : "Thinkle";
  return `${what} von ${post.author.displayName}`;
}

/** Hinweis über einem Beitrag, den nur noch man selbst (oder die Moderation) sieht. */
export function StatusNote({ post }: { post: PostView }) {
  if (post.status === "published") return null;
  if (post.status === "draft") {
    return (
      <p className="post__note">
        <Badge>Entwurf</Badge>
        <span>Noch nicht veröffentlicht – nur du siehst diesen Beitrag.</span>
      </p>
    );
  }
  return (
    <p className="veto post__veto">
      <Icon name="verborgen" />
      <span>
        <b>Ausgeblendet.</b> {post.viewer.isAuthor ? "Nur du siehst diesen Beitrag noch." : "Diesen Beitrag sieht nur noch, wer ihn geschrieben hat."}
        {post.hiddenReason ? ` Grund: ${post.hiddenReason}` : ""}
      </span>
    </p>
  );
}

/**
 * Ein Beitrag im Strom – für jede Art: Thinkle als Text, Audio oder Video, Essay, Antwort,
 * KI-Beitrag und der eigene ausgeblendete. Überall dieselbe Karte: im Denkraum, auf
 * Themenseiten, im Profil, in der Bibliothek und in der Suche.
 */
export function PostCard({ post, guest = false, className }: PostCardProps) {
  const hue = post.topics[0] ? topicHue(post.topics[0].hue) : undefined;
  const live = post.status === "published";
  const profile = `/koepfe/${post.author.username}`;

  if (post.agentRole) {
    const role = agentRoleLabels[post.agentRole].name;
    return (
      <article className={cx("post", "post--ki", !live && "post--muted", className)} id={`beitrag-${post.id}`} tabIndex={-1} aria-label={`Beitrag eines KI-Agenten (${role}), freigegeben von ${post.author.displayName}`}>
        <StatusNote post={post} />
        <div className="ki">
          <header className="ki__head">
            <KiBadge />
            <span className="ki__role">KI-Agent · {role}</span>
            <Link className="ki__when" href={post.href}>
              <PostTime timestamp={post.publishedAt} />
            </Link>
          </header>
          <p className="ki__text">
            <ThoughtText text={post.body} />
          </p>
          <div className="ki__ok">
            <Icon name="check" />
            <span>
              freigegeben von{" "}
              <Link className="ki__by" href={profile}>
                <b>{post.author.displayName}</b>
              </Link>
            </span>
            <PostMenu post={post} guest={guest} className="ki__more" />
          </div>
        </div>
        <TopicList topics={post.topics} />
        {live ? <PostActions post={post} guest={guest} /> : null}
      </article>
    );
  }

  const mark = kindMark(post);
  const hasLinks = post.kind !== "essay" && splitLinks(post.body).some((part) => part.type === "link");
  const thought = post.body ? (
    <p className="thought">
      <ThoughtText text={post.body} />
    </p>
  ) : null;

  return (
    <article className={cx("post", `post--${post.kind}`, !live && "post--muted", className)} id={`beitrag-${post.id}`} tabIndex={-1} style={hue} aria-label={articleLabel(post)}>
      <header className="post__head">
        <Link className="who" href={profile}>
          <Avatar name={post.author.displayName} userId={post.author.id} avatarVersion={post.author.avatarVersion} />
          <span className="who__name">{post.author.displayName}</span>
        </Link>
        {post.author.isDemo ? <DemoBadge className="post__demo" /> : null}
        <Link className="post__age" href={post.href}>
          <PostTime timestamp={post.publishedAt} />
        </Link>
        {mark ? (
          // Am Telefon weichen die Wörter dem Namen (strom.css); was das Symbol heißt, sagt das aria-label.
          <span className="post__kind" role="img" aria-label={mark.label}>
            <Icon name={mark.icon} />
            <span className="post__kindtext">{mark.label}</span>
          </span>
        ) : null}
        <PostMenu post={post} guest={guest} className="post__more" />
      </header>
      <StatusNote post={post} />

      {post.kind === "audio" && post.media ? <AudioPlayer media={post.media} description={post.body || `Audio von ${post.author.displayName}`} /> : null}
      {post.kind === "video" && post.media ? <VideoPlayer media={post.media} description={post.body || `Video von ${post.author.displayName}`} /> : null}

      {post.kind === "essay" && post.essay ? (
        <Link className="essaycard" href={post.href}>
          <Rings seed={post.essay.slug ?? post.id} width={620} height={300} cx={0.86} cy={0.06} />
          <span className="essaycard__kicker">
            <Icon name="essay" />
            {post.isReply ? "Replik" : "Essay"} · {formatReadingTime(post.essay.readingMinutes)}
          </span>
          <span className="essaycard__title">{post.essay.title}</span>
          {post.essay.subtitle ? <span className="essaycard__sub">{post.essay.subtitle}</span> : null}
        </Link>
      ) : thought ? (
        hasLinks ? (
          // Ein Link im Text darf nicht in einem Link stecken: dann führt die Zeitangabe zum Beitrag.
          <div className="post__body">{thought}</div>
        ) : (
          <Link className="post__body" href={post.href}>
            {thought}
          </Link>
        )
      ) : null}

      <TopicList topics={post.topics} />
      {live ? <PostActions post={post} guest={guest} /> : null}
    </article>
  );
}
