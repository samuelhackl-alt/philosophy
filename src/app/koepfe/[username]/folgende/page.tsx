import type { Metadata } from "next";

import { FollowList } from "@/components/profile/follow-list";
import { parseFollowCursor } from "@/components/profile/logic";
import { loadProfile, requireProfile } from "@/components/profile/profile-data";
import { Page } from "@/components/shell/page";
import { first, type Query } from "@/components/topic/logic";
import { site } from "@/config/site";
import { openGraphBase } from "@/lib/share";
import { listFollowers } from "@/server/people";

type FollowersPageProps = { params: Promise<{ username: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: FollowersPageProps): Promise<Metadata> {
  const { username } = await params;
  const { profile } = await loadProfile(username);
  if (!profile) return { title: "Nicht gefunden", robots: { index: false, follow: false } };
  return {
    title: `Folgende von ${profile.displayName}`,
    description: `Wer ${profile.displayName} (@${profile.username}) auf ${site.name} folgt.`,
    alternates: { canonical: `/koepfe/${profile.username}/folgende` },
    // Eine Liste von Namen ohne eigenen Inhalt: nicht in den Suchindex – den Profilen darin dürfen Suchmaschinen folgen.
    robots: { index: false, follow: true },
    openGraph: { ...openGraphBase, type: "profile", username: profile.username, url: `/koepfe/${profile.username}/folgende` },
  };
}

/** Wer diesem Kopf folgt – die Neuesten zuerst. */
export default async function FollowersPage({ params, searchParams }: FollowersPageProps) {
  const [{ username }, query] = await Promise.all([params, searchParams]);
  const { viewer, profile } = await requireProfile(username);
  const cursor = parseFollowCursor(first(query.vor));
  const { people, nextCursor, continued } = listFollowers(profile.id, viewer?.id ?? null, { cursor });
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
        listHref={`/koepfe/${profile.username}/folgende`}
        nextCursor={nextCursor}
        continued={continued}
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
