import Link from "next/link";

import { DemoBadge } from "@/components/ui/badge";
import { topicHue } from "@/components/ui/topic";
import { formatNumber, formatReadingTime } from "@/lib/format";
import type { PostView } from "@/server/posts/types";

import { Rings } from "./rings";

/**
 * Ein Essay als kleines Buch für die Seitenspalte („Essay der Woche“): Umschlag mit Ringen
 * im Farbton des ersten Themas, Titel, Untertitel, wer, Lesezeit, Resonanz.
 */
export function EssayMini({ post }: { post: PostView }) {
  if (!post.essay) return null;
  return (
    <Link className="essaymini" href={post.href} style={post.topics[0] ? topicHue(post.topics[0].hue) : undefined}>
      <span className="essaymini__cover">
        <Rings seed={post.essay.slug ?? post.id} width={92} height={124} k={15} cx={0.92} cy={0.1} />
      </span>
      <span>
        <span className="essaymini__title">{post.essay.title}</span>
        {post.essay.subtitle ? <span className="essaymini__sub">{post.essay.subtitle}</span> : null}
        <span className="essaymini__meta">
          <b>{post.author.displayName}</b>
          {post.author.isDemo ? <DemoBadge className="essaymini__demo" /> : null} · {formatReadingTime(post.essay.readingMinutes)} · <span className="num">{formatNumber(post.resonanceCount)}</span>
          {"\u00a0"}Resonanz
        </span>
      </span>
    </Link>
  );
}
