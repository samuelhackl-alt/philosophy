import type { Metadata } from "next";

import { FollowList } from "@/components/profile/follow-list";
import { loadProfile, requireProfile } from "@/components/profile/profile-data";
import { Page } from "@/components/shell/page";
import { site } from "@/config/site";
import { openGraphBase } from "@/lib/share";
import { listFollowers } from "@/server/people";

type FollowersPageProps = { params: Promise<{ username: string }> };

export async function generateMetadata({ params }: FollowersPageProps): Promise<Metadata> {
  const { username } = await params;
  const { profile } = await loadProfile(username);
  if (!profile) return { title: "Nicht gefunden", robots: { index: false, follow: false } };
  return {
    title: `Folgende von ${profile.displayName}`,
    description: `Wer ${profile.displayName} (@${profile.username}) auf ${site.name} folgt.`,
    alternates: { canonical: `/koepfe/${profile.username}/folgende` },
    openGraph: { ...openGraphBase, type: "profile", username: profile.username, url: `/koepfe/${profile.username}/folgende` },
  };
}

const LIMIT = 100;

/** Wer diesem Kopf folgt – die Neuesten zuerst. */
export default async function FollowersPage({ params }: FollowersPageProps) {
  const { username } = await params;
  const { viewer, profile } = await requireProfile(username);
  const people = listFollowers(profile.id, viewer?.id ?? null, LIMIT);
  const self = profile.viewer.isSelf;

  return (
    <Page
      title="Folgende"
      lead={self ? "Wer dir folgt." : `Wer ${profile.displayName} folgt.`}
      back={{ href: `/koepfe/${profile.username}`, label: profile.displayName }}
      className="page--kopfliste"
    >
      <FollowList
        people={people}
        total={profile.followerCount}
        guest={!viewer}
        label={`Folgende von ${profile.displayName}`}
        emptyTitle={self ? "Dir folgt noch niemand." : "Noch keine Folgenden."}
        emptyText={self ? "Teile, was dich beschäftigt – wer deine Gedanken schätzt, findet dich." : `${profile.displayName} folgt bisher niemand.`}
        profileHref={`/koepfe/${profile.username}`}
        self={self}
      />
    </Page>
  );
}
