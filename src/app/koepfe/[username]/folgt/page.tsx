import type { Metadata } from "next";

import { FollowList } from "@/components/profile/follow-list";
import { parseFollowCursor } from "@/components/profile/logic";
import { loadProfile, requireProfile } from "@/components/profile/profile-data";
import { Page } from "@/components/shell/page";
import { first, type Query } from "@/components/topic/logic";
import { site } from "@/config/site";
import { openGraphBase } from "@/lib/share";
import { listFollowing } from "@/server/people";

type FollowingPageProps = { params: Promise<{ username: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: FollowingPageProps): Promise<Metadata> {
  const { username } = await params;
  const { profile } = await loadProfile(username);
  if (!profile) return { title: "Nicht gefunden", robots: { index: false, follow: false } };
  return {
    title: `Wem ${profile.displayName} folgt`,
    description: `Die Köpfe, denen ${profile.displayName} (@${profile.username}) auf ${site.name} folgt.`,
    alternates: { canonical: `/koepfe/${profile.username}/folgt` },
    // Eine Liste von Namen ohne eigenen Inhalt: nicht in den Suchindex – den Profilen darin dürfen Suchmaschinen folgen.
    robots: { index: false, follow: true },
    openGraph: { ...openGraphBase, type: "profile", username: profile.username, url: `/koepfe/${profile.username}/folgt` },
  };
}

/** Wem dieser Kopf folgt – die Neuesten zuerst. */
export default async function FollowingPage({ params, searchParams }: FollowingPageProps) {
  const [{ username }, query] = await Promise.all([params, searchParams]);
  const { viewer, profile } = await requireProfile(username);
  const cursor = parseFollowCursor(first(query.vor));
  const { people, nextCursor, continued } = listFollowing(profile.id, viewer?.id ?? null, { cursor });
  const self = profile.viewer.isSelf;

  return (
    <Page
      title="Folgt"
      lead={self ? "Die Köpfe, denen du folgst." : `Die Köpfe, denen ${profile.displayName} folgt.`}
      back={{ href: `/koepfe/${profile.username}`, label: profile.displayName }}
      className="page--kopfliste"
    >
      <FollowList
        people={people}
        listHref={`/koepfe/${profile.username}/folgt`}
        nextCursor={nextCursor}
        continued={continued}
        total={profile.followingCount}
        guest={!viewer}
        label={`Köpfe, denen ${profile.displayName} folgt`}
        emptyTitle={self ? "Du folgst noch niemandem." : "Folgt noch niemandem."}
        emptyText={self ? "Folge Köpfen, deren Gedanken dich weiterbringen – ihre Beiträge sammeln sich dann in deinem Denkraum." : `${profile.displayName} folgt bisher keinem Kopf.`}
        profileHref={`/koepfe/${profile.username}`}
        self={self}
      />
    </Page>
  );
}
