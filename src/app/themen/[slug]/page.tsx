import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { loadTopicPage } from "@/app/_actions/stream";
import { TopicBubbles } from "@/components/bubbles/topic-bubbles";
import { PostList } from "@/components/post/post-list";
import { Page, SideBlock } from "@/components/shell/page";
import { TOPIC_SORTS, TOPIC_SORT_LABELS, type Query, first, parseCursor, parseTopicSort, topicHref } from "@/components/topic/logic";
import { TopicFollowStats } from "@/components/topic/topic-follow";
import { Avatar } from "@/components/ui/avatar";
import { DemoBadge } from "@/components/ui/badge";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs } from "@/components/ui/tabs";
import { topicHue } from "@/components/ui/topic";
import { site } from "@/config/site";
import { plural } from "@/lib/format";
import { openGraphBase } from "@/lib/share";
import { getViewer } from "@/server/auth/viewer";
import { listByTopic } from "@/server/posts/queries";
import { getTopicBySlug, mostActiveInTopic, relatedTopics } from "@/server/topics";

type TopicPageProps = { params: Promise<{ slug: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: TopicPageProps): Promise<Metadata> {
  const { slug } = await params;
  const topic = getTopicBySlug(slug, null);
  if (!topic) return { title: "Nicht gefunden", robots: { index: false, follow: false } };
  const description = topic.description ? `${topic.description} Thinkles und Essays zum Thema ${topic.name} auf ${site.name}.` : `Thinkles und Essays zum Thema ${topic.name} auf ${site.name}.`;
  return {
    title: `Thema ${topic.name}`,
    description,
    alternates: { canonical: `/themen/${topic.slug}` },
    openGraph: { ...openGraphBase, type: "website", title: `Thema ${topic.name}`, description, url: `/themen/${topic.slug}` },
  };
}

/**
 * Ein Thema: Kopf im Farbton des Themas, darunter die Beiträge nach Zeit oder nach Resonanz.
 * Daneben (am Telefon darunter) die aktivsten Köpfe und verwandte Themen als kleine Blasen.
 */
export default async function TopicPage({ params, searchParams }: TopicPageProps) {
  const [{ slug }, query, viewer] = await Promise.all([params, searchParams, getViewer()]);
  const topic = getTopicBySlug(slug, viewer?.id ?? null);
  if (!topic) notFound();
  const guest = !viewer;

  const sort = parseTopicSort(first(query.sort));
  const cursor = parseCursor(first(query.vor));
  const page = listByTopic({ topicId: topic.id, sort, viewer, cursor });
  const people = mostActiveInTopic(topic.id, 5);
  const related = relatedTopics(topic.id, 6);
  const composeHref = `/neu?thema=${encodeURIComponent(topic.slug)}`;

  const empty = cursor ? (
    <EmptyState as="h3" hue={topic.hue} title="Hier geht es nicht weiter." text="Diese Stelle in der Liste gibt es nicht mehr.">
      <LinkButton href={topicHref(topic.slug, sort)}>Zum Anfang</LinkButton>
    </EmptyState>
  ) : (
    <EmptyState as="h3" hue={topic.hue} title="Zu diesem Thema hat noch niemand etwas geteilt." text="Die erste Thinkle kann von dir kommen.">
      <LinkButton href={composeHref} variant="primary" icon="plus">
        Thinkle zu diesem Thema
      </LinkButton>
    </EmptyState>
  );

  return (
    <Page
      back={{ href: "/themen", label: "Themen" }}
      className="page--thema"
      asideLabel={`Rund um das Thema ${topic.name}`}
      aside={
        <>
          {people.length > 0 ? (
            <SideBlock title="Aktivste Köpfe">
              <ul>
                {people.map((person) => (
                  <li className="kopf kopf--plain" key={person.id}>
                    <Avatar name={person.displayName} userId={person.id} avatarVersion={person.avatarVersion} size={40} />
                    <Link href={`/koepfe/${person.username}`}>
                      <span className="kopf__name">
                        {person.displayName}
                        {person.isDemo ? <DemoBadge className="kopf__demo" /> : null}
                      </span>
                      {person.tagline ? <span className="kopf__bio">{person.tagline}</span> : null}
                      <span className="kopf__n">{plural(person.postCount, "Beitrag", "Beiträge")} zu diesem Thema</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </SideBlock>
          ) : null}
          {related.length > 0 ? (
            <SideBlock title="Verwandte Themen">
              <TopicBubbles topics={related} size="s" label="Verwandte Themen" />
            </SideBlock>
          ) : null}
        </>
      }
    >
      <header className="themahead" style={topicHue(topic.hue)}>
        <span className="themahead__bubble glass glass--m" aria-hidden="true" />
        <p className="themahead__kind">Thema</p>
        <h1 className="themahead__title">{topic.name}</h1>
        {topic.description ? <p className="themahead__text">{topic.description}</p> : null}
        <div className="themahead__bar">
          <TopicFollowStats topic={topic} guest={guest} />
        </div>
        <p className="themahead__compose">
          <LinkButton href={composeHref} variant="primary" icon="plus">
            Thinkle zu diesem Thema
          </LinkButton>
        </p>
      </header>

      <section aria-labelledby="thema-beitraege">
        <h2 className="visually-hidden" id="thema-beitraege">
          Beiträge
        </h2>
        <Tabs
          label="Reihenfolge der Beiträge"
          className="thematabs"
          current={topicHref(topic.slug, sort)}
          items={TOPIC_SORTS.map((item) => ({ href: topicHref(topic.slug, item), label: TOPIC_SORT_LABELS[item] }))}
        />
        <PostList
          key={`${topic.id}:${sort}:${cursor ?? ""}`}
          initial={page}
          loadMore={loadTopicPage.bind(null, topic.id, sort)}
          pageHref={topicHref(topic.slug, sort)}
          guest={guest}
          label={`Beiträge zum Thema ${topic.name}: ${TOPIC_SORT_LABELS[sort]}`}
          empty={empty}
        />
      </section>
    </Page>
  );
}
