"use client";

import { useState } from "react";

import { TopicFollowButton } from "@/components/social/follow-button";
import { formatNumber } from "@/lib/format";

import { adjustedCount } from "./logic";

type TopicFollowStatsProps = {
  topic: { id: string; name: string; postCount: number; followerCount: number; viewerFollows: boolean };
  /** true für Gäste: „Folgen“ öffnet die Einladung zum Konto */
  guest?: boolean;
};

/**
 * Zahlen eines Themas („12 Beiträge · 5 Folgende“) und der Knopf „Folgen“. Beides gehört
 * zusammen, weil die Zahl der Folgenden sofort mitgeht, wenn man umschaltet. Gibt zwei
 * Geschwister zurück (.themastats und den Knopf); die Anordnung bestimmt das Elternelement.
 */
export function TopicFollowStats({ topic, guest = false }: TopicFollowStatsProps) {
  const [following, setFollowing] = useState(topic.viewerFollows);
  // Neue Daten vom Server (z. B. nach router.refresh) gelten vor dem eigenen Stand.
  const [seen, setSeen] = useState(topic.viewerFollows);
  if (seen !== topic.viewerFollows) {
    setSeen(topic.viewerFollows);
    setFollowing(topic.viewerFollows);
  }
  const followers = adjustedCount(topic.followerCount, topic.viewerFollows, following);
  return (
    <>
      <p className="themastats">
        <span>
          <span className="num">{formatNumber(topic.postCount)}</span> {topic.postCount === 1 ? "Beitrag" : "Beiträge"}
        </span>
        <span data-stat="folgende">
          <span className="num">{formatNumber(followers)}</span> Folgende
        </span>
      </p>
      <TopicFollowButton topicId={topic.id} name={topic.name} following={topic.viewerFollows} guest={guest} onChange={setFollowing} />
    </>
  );
}
