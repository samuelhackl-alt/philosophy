import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { LinkButton } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import { TopicList } from "@/components/ui/topic";
import { plural } from "@/lib/format";
import type { OwnEssayItem } from "@/server/essays/types";

import { DeleteEssayButton } from "./delete-essay-button";
import { displayTitle, essayListState } from "./logic";

type EssayRowProps = {
  item: OwnEssayItem;
  /** Überschriftenebene, passend zur Seite */
  as?: "h2" | "h3";
  /** ohne Themen und ohne „Löschen“ (kurze Liste auf /schreiben) */
  compact?: boolean;
};

/** Ein eigener Essay in einer Liste: Zustand, Titel, Anfang, Umfang, letzte Änderung, Schritte. */
export function EssayRow({ item, as: Heading = "h2", compact = false }: EssayRowProps) {
  const state = essayListState(item);
  const title = displayTitle(item.title);
  const untitled = title !== item.title.trim();

  return (
    <li className="draft">
      <p className="draft__state">
        <Badge variant={state.tone}>{state.label}</Badge>
        {state.hint ? <span>{state.hint}</span> : null}
      </p>
      <Heading className={untitled ? "draft__title draft__title--none" : "draft__title"}>
        <Link href={item.editHref}>{title}</Link>
      </Heading>
      {item.excerpt ? <p className="draft__excerpt">{item.excerpt}</p> : <p className="draft__excerpt draft__excerpt--none">Noch kein Text.</p>}
      <p className="draft__meta">
        <span>{item.wordCount === 0 ? "Noch ohne Text" : plural(item.wordCount, "Wort", "Wörter")}</span>
        <span>
          geändert <RelativeTime timestamp={item.updatedAt} />
        </span>
        {item.isReplik ? <span>Replik</span> : null}
        {item.isExpandedThinkle ? <span>aus einer Thinkle ausgebaut</span> : null}
      </p>
      {compact ? null : <TopicList topics={item.topics} className="draft__topics" />}
      <div className="draft__actions">
        <LinkButton href={item.editHref} size="s" icon="bearbeiten" aria-label={`„${title}“ bearbeiten`}>
          Bearbeiten
        </LinkButton>
        {item.publicHref ? (
          <LinkButton href={item.publicHref} size="s" variant="quiet" iconEnd="pfeil" aria-label={`„${title}“ ansehen`}>
            Ansehen
          </LinkButton>
        ) : null}
        {compact ? null : <DeleteEssayButton postId={item.id} title={title} published={item.status === "published"} />}
      </div>
    </li>
  );
}
