import type { Metadata } from "next";

import { Page, SideBlock } from "@/components/shell/page";
import { OnlineCount } from "@/components/shell/presence";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoginPrompt } from "@/components/ui/login-prompt";
import { TopicChip } from "@/components/ui/topic";
import { getViewer } from "@/server/auth/viewer";
import { listTopicRefs } from "@/server/topics";

// Titel und Beschreibung kommen aus dem Root-Layout (Name und Leitsatz der Plattform).
export const metadata: Metadata = { alternates: { canonical: "/" } };

/** Der Denkraum. Solange noch nichts geteilt wurde: ein ruhiger Anfang mit den Themen. */
export default async function HomePage() {
  const viewer = await getViewer();
  const topics = listTopicRefs();

  return (
    <Page
      title="Denkraum"
      titleMode="desktop"
      meta={<OnlineCount />}
      asideLabel="Themen"
      aside={
        topics.length > 0 ? (
          <SideBlock title="Themen">
            <ul className="chips">
              {topics.map((topic) => (
                <li key={topic.id}>
                  <TopicChip topic={topic} href={`/themen/${topic.slug}`} />
                </li>
              ))}
            </ul>
          </SideBlock>
        ) : undefined
      }
    >
      {viewer ? (
        <EmptyState as="h2" title="Hier ist noch Luft für den ersten Gedanken." text="Sobald jemand eine Thinkle teilt, steigt sie hier als Blase auf. Den Anfang kannst du machen.">
          <LinkButton href="/neu" variant="primary" icon="plus">
            Neue Thinkle
          </LinkButton>
          <LinkButton href="/schreiben" icon="essay">
            Essay schreiben
          </LinkButton>
        </EmptyState>
      ) : (
        <LoginPrompt title="Hier ist noch Luft für den ersten Gedanken." />
      )}
    </Page>
  );
}
