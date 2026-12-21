import Link from "next/link";

import { TopicDot, topicHue } from "@/components/ui/topic";
import type { TopicView } from "@/server/topics";

import { TopicFollowStats } from "./topic-follow";

/**
 * Ein Thema als Zeile der Übersicht: Name im Farbton, Beschreibung, Zahlen und „Folgen“.
 * Gehört in eine Liste: <ul className="themalist">…</ul>. `as` ist die Überschrift-Ebene.
 */
export function TopicRow({ topic, guest = false, as: Heading = "h3" }: { topic: TopicView; guest?: boolean; as?: "h2" | "h3" }) {
  return (
    <li className="themarow" style={topicHue(topic.hue)}>
      <Heading className="themarow__name">
        <Link href={`/themen/${topic.slug}`}>
          <TopicDot hue={topic.hue} />
          {topic.name}
        </Link>
      </Heading>
      {topic.description ? <p className="themarow__text">{topic.description}</p> : null}
      <TopicFollowStats topic={topic} guest={guest} />
    </li>
  );
}
