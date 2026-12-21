import type { Metadata } from "next";

import {
  SEARCH_KINDS,
  SEARCH_KIND_LABELS,
  SEARCH_MAX_HITS,
  SEARCH_PAGE_SIZE,
  type Query,
  type SearchKind,
  chooseKind,
  cleanQuery,
  first,
  parseSearchKind,
  parseSearchOffset,
  queryState,
  searchHref,
} from "@/components/search/logic";
import { SearchHit } from "@/components/search/search-hit";
import { Page } from "@/components/shell/page";
import { SearchForm } from "@/components/shell/search-form";
import { PersonRow } from "@/components/social/person-row";
import { TopicRow } from "@/components/topic/topic-row";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadMore } from "@/components/ui/load-more";
import { LoginPrompt } from "@/components/ui/login-prompt";
import { Notice } from "@/components/ui/notice";
import { Tabs } from "@/components/ui/tabs";
import { site } from "@/config/site";
import { plural } from "@/lib/format";
import { getViewer } from "@/server/auth/viewer";
import { RATE, rateLimit, retryText } from "@/server/rate-limit";
import { clientKey } from "@/server/request";
import { type PostHit, searchPeople, searchPosts, searchTopics } from "@/server/search/query";

type SearchPageProps = { searchParams: Promise<Query> };

export async function generateMetadata({ searchParams }: SearchPageProps): Promise<Metadata> {
  const q = cleanQuery(first((await searchParams).q));
  return {
    title: q ? `„${q}“ – Suche` : "Suche",
    description: `Durchsuche ${site.name}: Thinkles und Essays nach ihren Worten, Köpfe und Themen nach ihrem Namen.`,
    alternates: { canonical: "/suche" },
    // Ergebnislisten gehören nicht in fremde Suchmaschinen.
    robots: q ? { index: false, follow: true } : undefined,
  };
}

const PEOPLE_LIMIT = 50;
const TOPIC_LIMIT = 50;

/** Liest die Beiträge von vorn bis einschließlich der Seite, die bei `offset` beginnt. */
function readPosts(q: string, viewer: { id: string; isAdmin: boolean } | null, offset: number): { hits: PostHit[]; nextCursor: string | null } {
  const wanted = offset + SEARCH_PAGE_SIZE;
  const hits: PostHit[] = [];
  let cursor: string | null = null;
  do {
    const page = searchPosts(q, viewer, { limit: Math.min(50, wanted - hits.length), cursor });
    hits.push(...page.hits);
    cursor = page.nextCursor;
  } while (cursor && Number(cursor) < wanted);
  return { hits, nextCursor: cursor && Number(cursor) < SEARCH_MAX_HITS ? cursor : null };
}

/**
 * Die Suche: ein Feld, drei Arten von Ergebnissen. Beiträge mit markierten Fundstellen; Themen
 * und Köpfe nach ihrem Namen, gleich mit „Folgen“. Alles steht in der Adresse (?q=, ?art=,
 * ?vor=) und funktioniert ohne Skript.
 */
export default async function SearchPage({ searchParams }: SearchPageProps) {
  const [query, viewer] = await Promise.all([searchParams, getViewer()]);
  const q = cleanQuery(first(query.q));
  const state = queryState(q);
  const wantedKind = parseSearchKind(first(query.art));
  const offset = parseSearchOffset(first(query.vor));
  const guest = !viewer;
  const viewerRef = viewer ? { id: viewer.id, isAdmin: viewer.isAdmin } : null;

  const field = (
    <div className="suche__field">
      <SearchForm defaultValue={q} placeholder="Gedanken, Köpfe, Themen" autoFocus={state === "empty"} palette={false} />
    </div>
  );

  if (state !== "ok") {
    return (
      <Page title="Suche" className="page--suche">
        {field}
        {state === "empty" ? (
          <EmptyState icon="suche" title="Wonach suchst du?" text="Such nach einem Wort aus einer Thinkle oder einem Essay, nach einem Kopf oder nach einem Thema.">
            <LinkButton href="/themen" variant="secondary">
              Themen ansehen
            </LinkButton>
            <LinkButton href="/koepfe" variant="secondary">
              Köpfe entdecken
            </LinkButton>
          </EmptyState>
        ) : (
          <EmptyState icon="suche" title="Das ist noch zu kurz." text="Gib mindestens zwei Buchstaben oder Ziffern ein, dann beginnt die Suche." />
        )}
      </Page>
    );
  }

  const limit = rateLimit(`search:${await clientKey()}`, RATE.searchPerClient.limit, RATE.searchPerClient.windowMs);
  if (!limit.ok) {
    return (
      <Page title="Suche" className="page--suche">
        {field}
        <Notice tone="error">Das waren sehr viele Suchanfragen in kurzer Zeit. Versuch es {retryText(limit.retryAfterSeconds)} noch einmal.</Notice>
      </Page>
    );
  }

  const topics = searchTopics(q, viewer?.id ?? null, TOPIC_LIMIT);
  const people = searchPeople(q, viewer?.id ?? null, PEOPLE_LIMIT);
  const posts = readPosts(q, viewerRef, offset);
  const counts: Record<SearchKind, number> = { beitraege: posts.hits.length, themen: topics.length, koepfe: people.length };
  const kind = chooseKind(wantedKind, counts);
  const nothing = counts.beitraege + counts.themen + counts.koepfe === 0;

  const tabs = (
    <Tabs
      label="Art der Ergebnisse"
      className="suche__tabs"
      current={searchHref(q, kind)}
      items={SEARCH_KINDS.map((item) => ({
        href: searchHref(q, item),
        label: SEARCH_KIND_LABELS[item],
        // Bei Beiträgen ist die Gesamtzahl nicht bekannt (es wird seitenweise gelesen).
        count: item === "beitraege" || counts[item] === 0 ? undefined : counts[item],
      }))}
    />
  );

  /** Wo es Treffer gibt, wenn die gewählte Art leer ist. */
  const elsewhere = SEARCH_KINDS.filter((item) => item !== kind && counts[item] > 0);
  const emptyKind = (
    <EmptyState
      as="h3"
      icon="suche"
      title={nothing ? `Nichts gefunden für „${q}“.` : `Keine ${SEARCH_KIND_LABELS[kind]} für „${q}“.`}
      text={
        nothing
          ? "Prüf die Schreibweise oder versuch es mit einem anderen, kürzeren Wort. Gesucht wird in Thinkles, Essays, Themen und den Namen der Köpfe."
          : "Unter den anderen Arten gibt es Treffer."
      }
    >
      {elsewhere.map((item) => (
        <LinkButton key={item} href={searchHref(q, item)} variant="secondary">
          {SEARCH_KIND_LABELS[item]} ansehen
        </LinkButton>
      ))}
      {nothing ? (
        <LinkButton href="/themen" variant="secondary">
          Themen ansehen
        </LinkButton>
      ) : null}
    </EmptyState>
  );

  return (
    <Page title="Suche" className="page--suche">
      {field}
      {tabs}
      <section className="suche__results" aria-labelledby="suche-ergebnisse">
        <h2 className="visually-hidden" id="suche-ergebnisse">
          {SEARCH_KIND_LABELS[kind]} für „{q}“
        </h2>

        {kind === "beitraege" ? (
          posts.hits.length === 0 ? (
            emptyKind
          ) : (
            <>
              <div className="stream suche__hits">
                {posts.hits.map((hit) => (
                  <SearchHit key={hit.post.id} hit={hit} />
                ))}
              </div>
              {posts.nextCursor ? <LoadMore href={searchHref(q, "beitraege", posts.nextCursor)} /> : null}
            </>
          )
        ) : null}

        {kind === "themen" ? (
          topics.length === 0 ? (
            emptyKind
          ) : (
            <>
              <p className="suche__count">{plural(topics.length, "Thema", "Themen")}</p>
              <ul className="suche__themen">
                {topics.map((topic) => (
                  <TopicRow key={topic.id} topic={topic} guest={guest} as="h3" />
                ))}
              </ul>
            </>
          )
        ) : null}

        {kind === "koepfe" ? (
          people.length === 0 ? (
            emptyKind
          ) : (
            <>
              <p className="suche__count">{people.length >= PEOPLE_LIMIT ? `Die ersten ${PEOPLE_LIMIT} Köpfe` : plural(people.length, "Kopf", "Köpfe")}</p>
              <ul className="suche__koepfe">
                {people.map((person) => (
                  <PersonRow key={person.id} person={person} guest={guest} />
                ))}
              </ul>
            </>
          )
        ) : null}
      </section>

      {guest && !nothing ? (
        <LoginPrompt compact next={searchHref(q, kind)} title="Gefunden, was dich beschäftigt?" text="Mit einem Konto kannst du Themen und Köpfen folgen, antworten und Beiträge in deiner Bibliothek sammeln." className="suche__invite" />
      ) : null}
    </Page>
  );
}
