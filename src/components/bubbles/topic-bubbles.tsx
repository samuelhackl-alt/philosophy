import Link from "next/link";

import { cx, vars } from "@/components/ui/cx";
import { hashString } from "@/components/ui/seed";
import { plural } from "@/lib/format";

import { topicBubbleSize } from "./layout";

/** Was eine Themen-Blase braucht (passt zu `TopicView` und `TopicRef`). */
export type TopicBubbleItem = {
  id: string;
  slug: string;
  name: string;
  hue: number;
  /** Beiträge der letzten 14 Tage – bestimmt die Größe */
  recentCount?: number;
  /** alle Beiträge – steht als Zahl in der Blase */
  postCount?: number;
};

export type TopicBubbleSize = "s" | "m" | "l";

/** Durchmesser und Drehung des Farbfilms je Thema – für Links und für die Auswahl gleich. */
export function topicBubbleStyle(topic: TopicBubbleItem, maxActivity: number, size: TopicBubbleSize) {
  const diameter = topicBubbleSize(topic.recentCount ?? 0, maxActivity, topic.name, size);
  return vars({ "--d": `${diameter}px`, "--h": topic.hue, "--rot": hashString(topic.slug) % 360 });
}

export function glassClass(size: TopicBubbleSize): string {
  return size === "l" ? "glass glass--m" : "glass";
}

type TopicBubblesProps = {
  topics: TopicBubbleItem[];
  /** s = klein (Seitenspalte, verwandte Themen) · m = Standard · l = groß (Themenseite) */
  size?: TopicBubbleSize;
  /** Zahl der Beiträge in der Blase zeigen (braucht `postCount`) */
  counts?: boolean;
  /** Was die Liste zeigt – wird vorgelesen */
  label?: string;
  className?: string;
};

/**
 * Themen als Blasen: jede führt zur Seite des Themas. Die Größe folgt der Aktivität der
 * letzten Tage, der Farbton ist der des Themas. Für Screenreader eine Liste von Links.
 */
export function TopicBubbles({ topics, size = "m", counts = false, label = "Themen", className }: TopicBubblesProps) {
  if (topics.length === 0) return null;
  const maxActivity = Math.max(0, ...topics.map((topic) => topic.recentCount ?? 0));
  return (
    <ul className={cx("themabubbles", `themabubbles--${size}`, className)} aria-label={label}>
      {topics.map((topic) => (
        <li key={topic.id}>
          <Link className={cx("themabubble", glassClass(size))} href={`/themen/${topic.slug}`} style={topicBubbleStyle(topic, maxActivity, size)}>
            <b>{topic.name}</b>
            {counts && topic.postCount !== undefined ? <span className="num">{plural(topic.postCount, "Beitrag", "Beiträge")}</span> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}
