import type { Metadata } from "next";

import { Page } from "@/components/shell/page";
import { PEOPLE_MAX_PAGE, PEOPLE_PAGE_SIZE, PEOPLE_SORTS, PEOPLE_SORT_LABELS, type PeopleSort, parsePeoplePage, parsePeopleSort, peopleHref } from "@/components/profile/logic";
import { PersonRow } from "@/components/social/person-row";
import { first, type Query } from "@/components/topic/logic";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadMore } from "@/components/ui/load-more";
import { LoginPrompt } from "@/components/ui/login-prompt";
import { Tabs } from "@/components/ui/tabs";
import { site } from "@/config/site";
import { getViewer } from "@/server/auth/viewer";
import { listPeople, suggestPeople } from "@/server/people";

type PeoplePageProps = { searchParams: Promise<Query> };

/**
 * Ab der zweiten Seite steht „noindex, follow“ dabei: Suchmaschinen folgen den Links zu den
 * Profilen, nehmen die immer längeren Fassungen derselben Liste aber nicht auf (und laufen die
 * Kette „Mehr laden“ nicht Seite für Seite ab).
 */
export async function generateMetadata({ searchParams }: PeoplePageProps): Promise<Metadata> {
  const page = parsePeoplePage(first((await searchParams).seite));
  return {
    title: "Köpfe",
    description: `Die Köpfe auf ${site.name}: Menschen, die originelle Gedanken teilen. Entdecke, wer gerade schreibt, und folge denen, deren Denken dich weiterbringt.`,
    alternates: { canonical: "/koepfe" },
    ...(page > 1 ? { robots: { index: false, follow: true } } : {}),
  };
}

const SORT_HINTS: Record<PeopleSort, string> = {
  aktiv: "Wer zuletzt etwas geteilt hat, steht oben.",
  folgende: "Die Köpfe mit den meisten Folgenden stehen oben.",
  neu: "Wer zuletzt dazugekommen ist, steht oben.",
};

/**
 * Die Köpfe: Reiter „Aktiv“, „Folgende“, „Neu“; „Mehr laden“ ist ein Link (?seite=) und zeigt
 * alle Seiten bis dorthin, damit nichts springt – gelesen in einem Zugriff, höchstens
 * `PEOPLE_MAX_PAGE` Seiten. Mitglieder sehen zuerst „Köpfe mit ähnlichen Themen“.
 */
export default async function PeoplePage({ searchParams }: PeoplePageProps) {
  const [query, viewer] = await Promise.all([searchParams, getViewer()]);
  const guest = !viewer;
  const sort = parsePeopleSort(first(query.sort));
  const page = parsePeoplePage(first(query.seite));

  const wanted = page * PEOPLE_PAGE_SIZE;
  // Einer mehr als gezeigt wird: Gibt es ihn, gibt es auch „Mehr laden“.
  const rows = listPeople({ viewerId: viewer?.id ?? null, sort, limit: wanted + 1 });
  const people = rows.slice(0, wanted);
  const hasMore = rows.length > wanted && page < PEOPLE_MAX_PAGE;
  const suggestions = viewer && page === 1 ? suggestPeople(viewer.id, 3) : [];

  return (
    <Page title="Köpfe" lead="Menschen, die hier denken. Folge denen, deren Gedanken dich weiterbringen." className="page--koepfe">
      {suggestions.length > 0 ? (
        <section className="koepfe__suggest" aria-labelledby="koepfe-aehnlich">
          <h2 className="sectionlabel" id="koepfe-aehnlich">
            Köpfe mit ähnlichen Themen
          </h2>
          <ul>
            {suggestions.map((person) => (
              <PersonRow key={person.id} person={person} anchorPrefix="vorschlag" />
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="koepfe-alle">
        <h2 className="visually-hidden" id="koepfe-alle">
          Alle Köpfe
        </h2>
        <Tabs label="Reihenfolge der Köpfe" className="koepfe__tabs" current={peopleHref(sort)} items={PEOPLE_SORTS.map((item) => ({ href: peopleHref(item), label: PEOPLE_SORT_LABELS[item] }))} />
        <p className="koepfe__hint">{SORT_HINTS[sort]}</p>
        {people.length === 0 ? (
          <EmptyState as="h3" icon="koepfe" title="Noch ist hier niemand." text="Sobald sich jemand ein Konto erstellt, erscheint er hier.">
            {guest ? (
              <LinkButton href="/registrieren" variant="primary">
                Konto erstellen
              </LinkButton>
            ) : null}
          </EmptyState>
        ) : (
          <ul className="koepfe__list" aria-label={`Köpfe: ${PEOPLE_SORT_LABELS[sort]}`}>
            {people.map((person) => (
              <PersonRow key={person.id} person={person} guest={guest} />
            ))}
          </ul>
        )}
        {hasMore ? <LoadMore href={peopleHref(sort, page + 1)} /> : null}
      </section>

      {guest ? <LoginPrompt compact next={peopleHref(sort)} as="h2" title="Folge den Köpfen, die dich weiterbringen." text="Mit einem Konto sammeln sich ihre Thinkles und Essays in deinem Denkraum." className="koepfe__invite" /> : null}
    </Page>
  );
}
