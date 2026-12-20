import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cx, vars } from "./cx";
import { Icon } from "./icon";

/** Was die Bausteine von einem Thema brauchen (passt zu `TopicRef` aus src/server/posts/types.ts). */
export type TopicLike = { slug: string; name: string; hue: number };

/** style-Angabe, die den Farbton eines Themas setzt: <div style={topicHue(topic.hue)}>. */
export function topicHue(hue: number) {
  return vars({ "--h": hue });
}

/** Der kleine Ring im Farbton des Themas – ohne Text, als Schmuck. */
export function TopicDot({ hue, className }: { hue: number; className?: string }) {
  return <span className={cx("dot", className)} style={topicHue(hue)} aria-hidden="true" />;
}

/** Ein Thema als ruhige Marke mit Punkt (unter Beiträgen). Führt zur Themenseite. */
export function TopicMark({ topic, className }: { topic: TopicLike; className?: string }) {
  return (
    <Link className={cx("thema", className)} href={`/themen/${topic.slug}`} style={topicHue(topic.hue)}>
      {topic.name}
    </Link>
  );
}

/** Die Themen eines Beitrags als Liste von Marken. Ohne Themen erscheint nichts. */
export function TopicList({ topics, className }: { topics: TopicLike[]; className?: string }) {
  if (topics.length === 0) return null;
  return (
    <ul className={cx("themen", className)} aria-label="Themen">
      {topics.map((topic) => (
        <li key={topic.slug}>
          <TopicMark topic={topic} />
        </li>
      ))}
    </ul>
  );
}

type TopicChipLink = { topic: TopicLike; href: string; current?: boolean; className?: string; children?: ReactNode };
type TopicChipToggle = { topic: TopicLike; href?: undefined; pressed: boolean; className?: string; children?: ReactNode } & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "aria-pressed" | "children" | "className" | "type"
>;

/**
 * Ein Thema als Chip. Mit `href` ein Link (z. B. Filter), sonst ein Umschalter mit `pressed`
 * (Themen wählen im Composer) – dann braucht er `onClick` aus einer Client-Komponente.
 */
export function TopicChip(props: TopicChipLink | TopicChipToggle) {
  if (props.href !== undefined) {
    const { topic, href, current, className, children } = props;
    return (
      <Link className={cx("chip", className)} href={href} style={topicHue(topic.hue)} aria-current={current ? "true" : undefined}>
        {children ?? topic.name}
      </Link>
    );
  }
  const { topic, pressed, className, children, href: _href, ...rest } = props;
  void _href;
  return (
    <button type="button" className={cx("chip", className)} style={topicHue(topic.hue)} aria-pressed={pressed} {...rest}>
      {children ?? topic.name}
      <Icon name="check" size="xs" />
    </button>
  );
}
