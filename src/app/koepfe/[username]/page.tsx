import type { Metadata } from "next";
import Link from "next/link";

import { loadAuthorPage } from "@/app/_actions/stream";
import { TopicBubbles } from "@/components/bubbles/topic-bubbles";
import { PostList } from "@/components/post/post-list";
import { loadProfile, requireProfile } from "@/components/profile/profile-data";
import { PROFILE_TABS, PROFILE_TAB_LABELS, type ProfileTab, parseProfileTab, profileDescription, profileHref, websiteLink } from "@/components/profile/logic";
import { ProfileMenu } from "@/components/profile/profile-menu";
import { ProfileStats } from "@/components/profile/profile-stats";
import { Page, SideBlock } from "@/components/shell/page";
import { first, parseCursor, type Query } from "@/components/topic/logic";
import { Avatar } from "@/components/ui/avatar";
import { DemoBadge } from "@/components/ui/badge";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { Tabs } from "@/components/ui/tabs";
import { site } from "@/config/site";
import { formatMonthYear, isoDate } from "@/lib/format";
import { openGraphBase } from "@/lib/share";
import { listByAuthor } from "@/server/posts/queries";

type ProfilePageProps = { params: Promise<{ username: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: ProfilePageProps): Promise<Metadata> {
  const { username } = await params;
  const { profile } = await loadProfile(username);
  if (!profile) return { title: "Nicht gefunden", robots: { index: false, follow: false } };
  const title = `${profile.displayName} (@${profile.username})`;
  const description = profileDescription(profile, site.name);
  const url = `/koepfe/${profile.username}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      ...openGraphBase,
      type: "profile",
      title,
      description,
      url,
      username: profile.username,
      // Mit eigenem Profilbild zeigt die Vorschau das Gesicht, sonst das Bild der Plattform.
      images: profile.avatarVersion === null ? openGraphBase.images : [{ url: `/api/avatar/${profile.id}?v=${profile.avatarVersion}`, width: 256, height: 256, alt: `Profilbild von ${profile.displayName}` }],
    },
  };
}

/** Was ein leerer Reiter sagt – auf dem eigenen Profil mit dem nächsten Schritt. */
function emptyTab(tab: ProfileTab, name: string, isSelf: boolean) {
  if (tab === "essays") {
    return isSelf ? (
      <EmptyState as="h3" icon="essay" title="Du hast noch keinen Essay veröffentlicht." text="Ein Essay gibt einem Gedanken Raum: mit Überschriften, Zitaten und Fußnoten.">
        <LinkButton href="/schreiben" variant="primary" icon="essay">
          Essay schreiben
        </LinkButton>
      </EmptyState>
    ) : (
      <EmptyState as="h3" icon="essay" title="Noch kein Essay." text={`${name} hat bisher keinen Essay veröffentlicht.`} />
    );
  }
  if (tab === "antworten") {
    return isSelf ? (
      <EmptyState as="h3" icon="antwort" title="Du hast noch nicht geantwortet." text="Antworten entstehen unter den Gedanken anderer – im Denkraum findest du Anlässe.">
        <LinkButton href="/">Zum Denkraum</LinkButton>
      </EmptyState>
    ) : (
      <EmptyState as="h3" icon="antwort" title="Noch keine Antworten." text={`${name} hat bisher auf keinen Beitrag geantwortet.`} />
    );
  }
  return isSelf ? (
    <EmptyState as="h3" title="Hier ist noch Luft für deinen ersten Gedanken." text="Eine Thinkle ist kurz: als Text, Audio oder Video.">
      <LinkButton href="/neu" variant="primary" icon="plus">
        Neue Thinkle
      </LinkButton>
    </EmptyState>
  ) : (
    <EmptyState as="h3" title="Noch keine Thinkle." text={`${name} hat bisher keine Thinkle geteilt.`} />
  );
}

/**
 * Das Profil eines Kopfs: Bild, Name, Kurzzeile, Biografie, Zahlen und „Folgen“, ein kleiner
 * Schwarm der Themen – und darunter Thinkles, Essays und Antworten in drei Reitern.
 */
export default async function ProfilePage({ params, searchParams }: ProfilePageProps) {
  const [{ username }, query] = await Promise.all([params, searchParams]);
  const { viewer, profile } = await requireProfile(username);
  const guest = !viewer;

  const tab = parseProfileTab(first(query.tab));
  const cursor = parseCursor(first(query.vor));
  const page = listByAuthor({ authorId: profile.id, tab, viewer, cursor });
  const counts: Record<ProfileTab, number> = { thinkles: profile.thinkleCount, essays: profile.essayCount, antworten: profile.replyCount };
  const website = websiteLink(profile.website);
  // Die Blasen der Themen wachsen mit der Zahl der Beiträge dieses Kopfs.
  const topics = profile.topics.map((topic) => ({ ...topic, recentCount: topic.postCount }));
  const topicsLabel = `Themen von ${profile.displayName}`;

  const empty = cursor ? (
    <EmptyState as="h3" title="Hier geht es nicht weiter." text="Diese Stelle in der Liste gibt es nicht mehr.">
      <LinkButton href={profileHref(profile.username, tab)}>Zum Anfang</LinkButton>
    </EmptyState>
  ) : (
    emptyTab(tab, profile.displayName, profile.viewer.isSelf)
  );

  return (
    <Page
      back={{ href: "/koepfe", label: "Köpfe" }}
      backTools={<ProfileMenu profile={{ id: profile.id, username: profile.username, displayName: profile.displayName, isSelf: profile.viewer.isSelf }} guest={guest} />}
      className="page--profil"
      asideOn="desktop"
      asideLabel={topicsLabel}
      aside={
        topics.length > 0 ? (
          <SideBlock title="Themen">
            <TopicBubbles topics={topics} size="s" label={topicsLabel} />
          </SideBlock>
        ) : undefined
      }
    >
      <header className="profil">
        <div className="profil__top">
          <Avatar name={profile.displayName} userId={profile.id} avatarVersion={profile.avatarVersion} size={104} className="profil__avatar" />
          <div className="profil__id">
            <h1 className="profil__name">{profile.displayName}</h1>
            <p className="profil__handle">
              <span>@{profile.username}</span>
              {profile.isDemo ? <DemoBadge /> : null}
            </p>
          </div>
        </div>
        {profile.tagline ? <p className="profil__tagline">{profile.tagline}</p> : null}
        {profile.bio ? <p className="profil__bio">{profile.bio}</p> : null}
        <ul className="profil__meta">
          {website ? (
            <li>
              <Icon name="link" size="s" />
              <a className="link" href={website.href} rel="nofollow noopener noreferrer" target="_blank">
                {website.label}
                <span className="visually-hidden"> (Website, öffnet in einem neuen Tab)</span>
              </a>
            </li>
          ) : null}
          <li>
            <Icon name="uhr" size="s" />
            <span>
              Dabei seit <time dateTime={isoDate(profile.createdAt).slice(0, 7)}>{formatMonthYear(profile.createdAt)}</time>
            </span>
          </li>
        </ul>
        <ProfileStats
          profile={{
            id: profile.id,
            username: profile.username,
            displayName: profile.displayName,
            followerCount: profile.followerCount,
            followingCount: profile.followingCount,
            postCount: profile.thinkleCount + profile.essayCount + profile.replyCount,
            viewer: profile.viewer,
          }}
          guest={guest}
        />
        {topics.length > 0 ? (
          <section className="profil__themen" aria-labelledby="profil-themen">
            <h2 className="sectionlabel" id="profil-themen">
              Themen
            </h2>
            <TopicBubbles topics={topics} size="s" label={topicsLabel} />
          </section>
        ) : null}
      </header>

      <section aria-labelledby="profil-beitraege">
        <h2 className="visually-hidden" id="profil-beitraege">
          Beiträge
        </h2>
        <Tabs
          label={`Beiträge von ${profile.displayName}`}
          className="profil__tabs"
          current={profileHref(profile.username, tab)}
          items={PROFILE_TABS.map((item) => ({ href: profileHref(profile.username, item), label: PROFILE_TAB_LABELS[item], count: counts[item] }))}
        />
        <PostList
          key={`${profile.id}:${tab}:${cursor ?? ""}`}
          initial={page}
          loadMore={loadAuthorPage.bind(null, profile.id, tab)}
          pageHref={profileHref(profile.username, tab)}
          guest={guest}
          label={`${PROFILE_TAB_LABELS[tab]} von ${profile.displayName}`}
          empty={empty}
        />
      </section>

      {guest ? (
        <p className="profil__guest">
          <Link className="link" href="/registrieren">
            Konto erstellen
          </Link>
          , um {profile.displayName} zu folgen und zu antworten.
        </p>
      ) : null}
    </Page>
  );
}
