import Link from "next/link";

import { Avatar } from "@/components/ui/avatar";
import { DemoBadge } from "@/components/ui/badge";
import { formatNumber } from "@/lib/format";
import type { PersonView } from "@/server/people";

import { FollowButton } from "./follow-button";

type PersonRowProps = {
  person: PersonView;
  /** true für Gäste: „Folgen“ öffnet die Einladung zum Konto */
  guest?: boolean;
};

/**
 * Ein Kopf als Zeile: Bild, Name, Kurzbeschreibung, Zahl der Folgenden und „Folgen“. Ein erfundenes
 * Profil aus den Beispielinhalten trägt neben dem Namen „Beispielprofil“.
 * Gehört in eine Liste: <ul>{people.map((person) => <PersonRow key={person.id} … />)}</ul>.
 */
export function PersonRow({ person, guest = false }: PersonRowProps) {
  return (
    <li className="kopf">
      <Avatar name={person.displayName} userId={person.id} avatarVersion={person.avatarVersion} size={40} />
      <Link href={`/koepfe/${person.username}`}>
        <span className="kopf__name">
          {person.displayName}
          {person.isDemo ? <DemoBadge className="kopf__demo" /> : null}
        </span>
        {person.tagline ? <span className="kopf__bio">{person.tagline}</span> : null}
        <span className="kopf__n">
          <span className="num">{formatNumber(person.followerCount)}</span> Folgende
        </span>
      </Link>
      {person.isSelf ? null : <FollowButton userId={person.id} name={person.displayName} following={person.viewerFollows} guest={guest} />}
    </li>
  );
}
