import Link from "next/link";
import type { ReactNode } from "react";

import { Avatar } from "@/components/ui/avatar";
import { DemoBadge, KiBadge } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icon";
import { RelativeTime } from "@/components/ui/relative-time";
import { TopicList, topicHue } from "@/components/ui/topic";
import { agentRoleLabels } from "@/config/site";
import { formatReadingTime } from "@/lib/format";
import type { PostHit, Segment } from "@/server/search/query";

import { splitTitleSegments } from "./logic";

/**
 * Text mit Fundstellen: aus den Abschnitten der Suche werden <mark>-Elemente. Der Text kommt
 * als Text ins Dokument – nie als HTML.
 */
export function Marked({ segments }: { segments: Segment[] }): ReactNode {
  return segments.map((segment, index) => (segment.hit ? <mark key={index}>{segment.text}</mark> : segment.text));
}

function kindMark(hit: PostHit): { icon: IconName; label: string } {
  const { post } = hit;
  if (post.agentRole) return { icon: "agent", label: `KI-Agent · ${agentRoleLabels[post.agentRole].name}` };
  if (post.kind === "essay") return { icon: "essay", label: post.isReply ? "Replik" : "Essay" };
  if (post.kind === "audio") return { icon: "mic", label: post.isReply ? "Antwort · Audio" : "Audio" };
  if (post.kind === "video") return { icon: "video", label: post.isReply ? "Antwort · Video" : "Video" };
  return post.isReply ? { icon: "antwort", label: "Antwort" } : { icon: "text", label: "Thinkle" };
}

/**
 * Ein Beitrag als Treffer der Suche: Kopf wie im Strom, darunter der Ausschnitt mit den
 * gefundenen Wörtern. Die ganze Fundstelle führt zum Beitrag.
 */
export function SearchHit({ hit }: { hit: PostHit }) {
  const { post, snippet } = hit;
  const heading = hit.title && post.essay ? splitTitleSegments(hit.title, post.essay.title) : null;
  const mark = kindMark(hit);
  const hue = post.topics[0] ? topicHue(post.topics[0].hue) : undefined;
  const what = `${mark.label} von ${post.author.displayName}`;
  return (
    <article className={cx("post", "hit", post.agentRole && "hit--ki")} style={hue} aria-label={what}>
      <header className="post__head">
        <Link className="who" href={`/koepfe/${post.author.username}`}>
          <Avatar name={post.author.displayName} userId={post.author.id} avatarVersion={post.author.avatarVersion} />
          <span className="who__name">{post.author.displayName}</span>
        </Link>
        {post.author.isDemo ? <DemoBadge className="post__demo" /> : null}
        <span className="post__age">
          <RelativeTime timestamp={post.publishedAt} card />
        </span>
        <span className="post__kind" role="img" aria-label={mark.label}>
          {post.agentRole ? <KiBadge /> : <Icon name={mark.icon} />}
          <span className="post__kindtext">{mark.label}</span>
        </span>
      </header>
      <Link className="hit__body" href={post.href}>
        {post.kind === "essay" && post.essay ? (
          <>
            <h3 className="hit__title">{heading ? <Marked segments={heading.title} /> : post.essay.title}</h3>
            {heading && heading.rest.length > 0 ? (
              <span className="hit__sub">
                <Marked segments={heading.rest} />
              </span>
            ) : post.essay.subtitle && !heading ? (
              <span className="hit__sub">{post.essay.subtitle}</span>
            ) : null}
            <span className="hit__meta">{formatReadingTime(post.essay.readingMinutes)}</span>
          </>
        ) : null}
        {snippet.length > 0 ? (
          <p className={cx("hit__snippet", post.kind === "essay" && "hit__snippet--essay")}>
            <Marked segments={snippet} />
          </p>
        ) : post.kind !== "essay" ? (
          <p className="hit__snippet hit__snippet--quiet">{post.kind === "audio" ? "Audio ohne Beschreibung" : post.kind === "video" ? "Video ohne Beschreibung" : "Zum Beitrag"}</p>
        ) : null}
      </Link>
      <TopicList topics={post.topics} />
    </article>
  );
}
