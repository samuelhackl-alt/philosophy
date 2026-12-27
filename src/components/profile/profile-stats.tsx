"use client";

import Link from "next/link";

import { FollowButton } from "@/components/social/follow-button";
import { useKnownToggle } from "@/components/social/use-toggle";
import { LinkButton } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";

type ProfileStatsProps = {
  profile: {
    id: string;
    username: string;
    displayName: string;
    followerCount: number;
    followingCount: number;
    postCount: number;
    viewer: { isSelf: boolean; follows: boolean; followedBy: boolean };
  };
  /** true für Gäste: „Folgen“ öffnet die Einladung zum Konto */
  guest?: boolean;
};

/**
 * Zahlen eines Profils (Beiträge, Folgende, Folgt) und daneben „Folgen“ – oder auf dem eigenen
 * Profil „Profil bearbeiten“. Die Zahl der Folgenden kommt nach dem Umschalten vom Server
 * zurück und wird sofort gezeigt.
 */
export function ProfileStats({ profile, guest = false }: ProfileStatsProps) {
  // Die Zahl aus `profile` – oder, nach „Zurück“ auf eine gemerkte Seite, die aus der letzten Bestätigung.
  const known = useKnownToggle("follow", profile.id, profile, { on: profile.viewer.follows, count: profile.followerCount }, guest || profile.viewer.isSelf);
  const followers = known.count ?? profile.followerCount;
  const base = `/koepfe/${profile.username}`;
  return (
    <div className="profil__bar">
      <ul className="profil__stats" aria-label="Zahlen">
        <li>
          <span className="profil__stat">
            <span className="num">{formatNumber(profile.postCount)}</span> {profile.postCount === 1 ? "Beitrag" : "Beiträge"}
          </span>
        </li>
        <li>
          <Link className="profil__stat" href={`${base}/folgende`} data-stat="folgende">
            <span className="num">{formatNumber(followers)}</span> Folgende
          </Link>
        </li>
        <li>
          <Link className="profil__stat" href={`${base}/folgt`}>
            Folgt <span className="num">{formatNumber(profile.followingCount)}</span>
          </Link>
        </li>
      </ul>
      <div className="profil__action">
        {profile.viewer.isSelf ? (
          <LinkButton href="/einstellungen" size="s" icon="bearbeiten">
            Profil bearbeiten
          </LinkButton>
        ) : (
          <>
            {profile.viewer.followedBy ? <span className="profil__back">Folgt dir</span> : null}
            <FollowButton userId={profile.id} name={profile.displayName} following={profile.viewer.follows} guest={guest} source={profile} />
          </>
        )}
      </div>
    </div>
  );
}
