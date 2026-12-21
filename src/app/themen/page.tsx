import type { Metadata } from "next";
import Link from "next/link";

import { TopicBubbles } from "@/components/bubbles/topic-bubbles";
import { Page } from "@/components/shell/page";
import { SearchForm } from "@/components/shell/search-form";
import { splitByFollow } from "@/components/topic/logic";
import { TopicRow } from "@/components/topic/topic-row";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { loginHref } from "@/components/ui/login-prompt";
import { site } from "@/config/site";
import { getViewer } from "@/server/auth/viewer";
import { listTopics } from "@/server/topics";

export const metadata: Metadata = {
  title: "Themen",
  description: `Die Themen auf ${site.name}: jedes eine Blase in ihrem Farbton, je reger das Gespräch, desto größer. Folge den Themen, die dich beschäftigen.`,
  alternates: { canonical: "/themen" },
};

/**
 * Alle Themen: oben als Blasen (Größe nach der Aktivität der letzten 14 Tage), darunter als
 * Liste mit Beschreibung, Zahlen und „Folgen“. Mitglieder sehen zuerst die Themen, denen sie folgen.
 */
export default async function TopicsPage() {
  const viewer = await getViewer();
  const guest = !viewer;
  const topics = listTopics(viewer?.id ?? null);
  const { followed, others } = splitByFollow(topics);

  return (
    <Page title="Themen" lead="Jedes Thema ist eine Blase in ihrem Farbton. Je reger das Gespräch der letzten Tage, desto größer." tools={<SearchForm />} width="wide" className="page--themen">
      {topics.length === 0 ? (
        <EmptyState as="h2" title="Noch gibt es keine Themen." text="Sobald Themen eingerichtet sind, erscheinen sie hier als Blasen.">
          <LinkButton href="/">Zum Denkraum</LinkButton>
        </EmptyState>
      ) : (
        <>
          <section className="themenfeld" aria-labelledby="themen-blasen">
            <h2 className="visually-hidden" id="themen-blasen">
              Themen als Blasen
            </h2>
            <TopicBubbles topics={topics} size="l" counts label="Themen als Blasen – je reger, desto größer" />
          </section>

          {followed.length > 0 ? (
            <section className="themensection" aria-labelledby="themen-deine">
              <h2 className="sectionlabel" id="themen-deine">
                Deine Themen
              </h2>
              <ul className="themalist">
                {followed.map((topic) => (
                  <TopicRow key={topic.id} topic={topic} />
                ))}
              </ul>
            </section>
          ) : null}

          {others.length > 0 ? (
            <section className="themensection" aria-labelledby="themen-alle">
              <h2 className="sectionlabel" id="themen-alle">
                {followed.length > 0 ? "Weitere Themen" : "Alle Themen"}
              </h2>
              <ul className="themalist">
                {others.map((topic) => (
                  <TopicRow key={topic.id} topic={topic} guest={guest} />
                ))}
              </ul>
            </section>
          ) : null}

          {guest ? (
            <p className="themenhint">
              Mit einem Konto folgst du Themen, und ihre Thinkles sammeln sich in deinem Denkraum.{" "}
              <Link className="link" href="/registrieren">
                Konto erstellen
              </Link>{" "}
              oder{" "}
              <Link className="link" href={loginHref("/themen")}>
                anmelden
              </Link>
              .
            </p>
          ) : null}
        </>
      )}
    </Page>
  );
}
