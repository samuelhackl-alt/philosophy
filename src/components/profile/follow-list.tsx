import { PersonRow } from "@/components/social/person-row";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { formatNumber } from "@/lib/format";
import type { PersonView } from "@/server/people";

type FollowListProps = {
  people: PersonView[];
  /** Zahl aller Einträge; ist sie größer als die Liste, sagt eine Zeile, dass nur die neuesten zu sehen sind */
  total: number;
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

/** Die Listen „Folgende“ und „Folgt“ eines Profils: Köpfe als Zeilen, jeweils mit „Folgen“. */
export function FollowList({ people, total, guest, label, emptyTitle, emptyText, profileHref, self }: FollowListProps) {
  if (people.length === 0) {
    return (
      <EmptyState as="h2" icon="koepfe" title={emptyTitle} text={emptyText}>
        {self ? <LinkButton href="/koepfe">Köpfe entdecken</LinkButton> : <LinkButton href={profileHref}>Zum Profil</LinkButton>}
      </EmptyState>
    );
  }
  return (
    <>
      <ul className="koepfe__list" aria-label={label}>
        {people.map((person) => (
          <PersonRow key={person.id} person={person} guest={guest} />
        ))}
      </ul>
      {total > people.length ? (
        <p className="koepfe__hint koepfe__hint--end">
          Zu sehen sind die neuesten {formatNumber(people.length)} von {formatNumber(total)}.
        </p>
      ) : null}
    </>
  );
}
