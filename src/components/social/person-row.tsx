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
  /**
   * Vorsilbe des Ankers der Zeile (`<anchorPrefix>-<id>`, Standard `kopf`). Stehen auf einer Seite zwei
   * Listen, in denen derselbe Kopf vorkommen kann, bekommt eine davon eine andere.
   */
  anchorPrefix?: string;
};

/**
 * Ein Kopf als Zeile: Bild, Name, Kurzbeschreibung, Zahl der Folgenden und „Folgen“. Ein erfundenes
 * Profil aus den Beispielinhalten trägt neben dem Namen „Beispielprofil“.
 * Gehört in eine Liste: <ul>{people.map((person) => <PersonRow key={person.id} … />)}</ul>.
 * Die Zeile trägt einen Anker: dorthin kommt die Seite zurück, wenn „Folgen“ ohne Skript abgeschickt wird.
 */
export function PersonRow({ person, guest = false, anchorPrefix = "kopf" }: PersonRowProps) {
  const anchor = `${anchorPrefix}-${person.id}`;
  return (
    <li className="kopf" id={anchor}>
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
      {person.isSelf ? null : <FollowButton userId={person.id} name={person.displayName} following={person.viewerFollows} guest={guest} anchor={anchor} />}
    </li>
  );
}
