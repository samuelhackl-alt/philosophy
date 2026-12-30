import Link from "next/link";

import { PersonRow } from "@/components/social/person-row";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadMore } from "@/components/ui/load-more";
import { formatNumber } from "@/lib/format";
import type { PersonView } from "@/server/people";

import { ListFocus } from "./list-focus";

type FollowListProps = {
  /** die Köpfe dieser Seite der Liste */
  people: PersonView[];
  /** Zahl aller Einträge; zeigt die Seite nicht alle, sagt eine Zeile, wie viele es sind */
  total: number;
  /** Adresse der Liste (ohne Cursor), z. B. `/koepfe/<name>/folgende` */
  listHref: string;
  /** Cursor der nächsten Seite (`PeoplePage.nextCursor`); `null`: mit dieser Seite endet die Liste */
  nextCursor: string | null;
  /** true, wenn die Seite nicht am Anfang der Liste beginnt (`FollowPage.continued`: vor dem Cursor aus `?vor=` steht jemand) */
  continued: boolean;
  guest: boolean;
  /** Was die Liste zeigt – wird vorgelesen */
  label: string;
  emptyTitle: string;
  emptyText: string;
  /** Adresse des Profils, zu dem die Liste gehört */
  profileHref: string;
  /** true auf dem eigenen Profil: der leere Zustand führt zu den Köpfen */
  self: boolean;
};

/**
 * Die Listen „Folgende“ und „Folgt“ eines Profils: Köpfe als Zeilen, jeweils mit „Folgen“. Lange
 * Listen kommen in Seiten; „Mehr laden“ führt zum nächsten Abschnitt (`?vor=<cursor>`, auch ohne Skript).
 */
export function FollowList({ people, total, listHref, nextCursor, continued, guest, label, emptyTitle, emptyText, profileHref, self }: FollowListProps) {
  if (people.length === 0 && continued) {
    // Ein Cursor hinter dem Ende (die Liste ist inzwischen kürzer) oder aus einem alten Link.
    return (
      <EmptyState as="h2" icon="koepfe" title="Hier geht es nicht weiter." text="Diese Stelle in der Liste gibt es nicht mehr.">
        <LinkButton href={listHref}>Zum Anfang</LinkButton>
      </EmptyState>
    );
  }
  if (people.length === 0) {
    return (
      <EmptyState as="h2" icon="koepfe" title={emptyTitle} text={emptyText}>
        {self ? <LinkButton href="/koepfe">Köpfe entdecken</LinkButton> : <LinkButton href={profileHref}>Zum Profil</LinkButton>}
      </EmptyState>
    );
  }
  return (
    <div className="koepfe__paged" id="liste" tabIndex={-1}>
      {/* Nach „Mehr laden“ steht der Fokus am Anfang des neuen Abschnitts – dort, wo auch die Seite steht. */}
      <ListFocus targetId="liste" section={people[0]?.id ?? ""} />
      {continued ? (
        <p className="koepfe__hint koepfe__hint--start">
          Du bist weiter hinten in der Liste.{" "}
          <Link className="link" href={listHref}>
            Zum Anfang
          </Link>
        </p>
      ) : null}
      <ul className="koepfe__list" aria-label={label}>
        {people.map((person) => (
          <PersonRow key={person.id} person={person} guest={guest} />
        ))}
      </ul>
      {(continued || nextCursor) && total > people.length ? (
        <p className="koepfe__hint koepfe__hint--end">
          {continued ? `Zu sehen sind ${formatNumber(people.length)} weitere von ${formatNumber(total)}.` : `Zu sehen sind die neuesten ${formatNumber(people.length)} von ${formatNumber(total)}.`}
        </p>
      ) : null}
      {nextCursor ? <LoadMore href={`${listHref}?vor=${encodeURIComponent(nextCursor)}#liste`} scroll /> : null}
    </div>
  );
}
