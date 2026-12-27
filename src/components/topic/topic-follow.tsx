"use client";

import { TopicFollowButton } from "@/components/social/follow-button";
import { useKnownToggle } from "@/components/social/use-toggle";
import { formatNumber } from "@/lib/format";

import { adjustedCount } from "./logic";

type TopicFollowStatsProps = {
  topic: { id: string; name: string; postCount: number; followerCount: number; viewerFollows: boolean };
  /** true für Gäste: „Folgen“ öffnet die Einladung zum Konto */
  guest?: boolean;
  /** Anker der Stelle, an der die Seite ohne Skript nach dem Umschalten wieder steht (die Zeile des Themas) */
  anchor?: string;
};

/**
 * Zahlen eines Themas („12 Beiträge · 5 Folgende“) und der Knopf „Folgen“. Beides gehört
 * zusammen, weil die Zahl der Folgenden mitgeht, sobald der Server das Umschalten bestätigt hat.
 * Gibt zwei Geschwister zurück (.themastats und den Knopf); die Anordnung bestimmt das Elternelement.
 */
export function TopicFollowStats({ topic, guest = false, anchor }: TopicFollowStatsProps) {
  // Der bestätigte Stand: aus `topic` – oder, nach „Zurück“ auf eine gemerkte Seite, was der Server
  // inzwischen bestätigt hat. Neue Daten vom Server gelten vor dem Gemerkten.
  const following = useKnownToggle("topic", topic.id, topic, { on: topic.viewerFollows }, guest).on;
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
      <TopicFollowButton topicId={topic.id} name={topic.name} following={topic.viewerFollows} guest={guest} anchor={anchor} source={topic} />
    </>
  );
}
