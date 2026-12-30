import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";

import { loadStreamPage } from "@/app/_actions/stream";
import { BubbleField } from "@/components/bubbles/bubble-field";
import { toBubbleItems } from "@/components/bubbles/item";
import { type DenkraumView, VIEW_COOKIE, parseView } from "@/components/bubbles/view";
import { BubbleViewNote, DenkraumViewProvider, FieldSpace, ViewSwitch } from "@/components/bubbles/view-switch";
import { EssayMini } from "@/components/post/essay-mini";
import { PostList } from "@/components/post/post-list";
import { Page, SideBlock } from "@/components/shell/page";
import { OnlineCount } from "@/components/shell/presence";
import { SearchForm } from "@/components/shell/search-form";
import { PersonRow } from "@/components/social/person-row";
import { Avatar } from "@/components/ui/avatar";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { loginHref } from "@/components/ui/login-prompt";
import { Notice } from "@/components/ui/notice";
import { Tabs } from "@/components/ui/tabs";
import { TopicList } from "@/components/ui/topic";
import { site } from "@/config/site";
import { getViewer } from "@/server/auth/viewer";
import { suggestPeople } from "@/server/people";
import { getFeaturedEssay, listOwnRecent, listStream, withOwnFirst } from "@/server/posts/queries";
import type { StreamTab } from "@/server/posts/types";
import { listTopics } from "@/server/topics";

export const metadata: Metadata = {
  title: { absolute: `Denkraum – ${site.name}` },
  description: site.description,
  alternates: { canonical: "/" },
};

type HomeProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const TAB_LABELS: Record<StreamTab, string> = { "fuer-dich": "Für dich", neu: "Neu", resonanz: "Resonanz" };
const TABS: StreamTab[] = ["fuer-dich", "neu", "resonanz"];

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Adresse des Denkraums mit Reiter, Ansicht und (für „Mehr laden“ ohne Skript) Cursor. */
function homeHref(options: { tab?: StreamTab | null; view?: DenkraumView | null; cursor?: string | null }): string {
  const query = new URLSearchParams();
  if (options.tab) query.set("tab", options.tab);
  if (options.view) query.set("ansicht", options.view);
  if (options.cursor) query.set("vor", options.cursor);
  const text = query.toString();
  return text ? `/?${text}` : "/";
}

/**
 * Der Denkraum: Thinkles als Blasenfeld und als Strom – dieselbe Auswahl in zwei Formen.
 * Gäste sehen den Leitsatz und eine Einladung, Mitglieder die Reiter „Für dich“, „Neu“ und
 * „Resonanz“. Am Mac stehen Feld und Strom nebeneinander; auf iPhone und iPad schaltet
 * „Blasen | Strom“ um.
 */
export default async function HomePage({ searchParams }: HomeProps) {
  const [viewer, params, cookieStore] = await Promise.all([getViewer(), searchParams, cookies()]);
  const guest = !viewer;
  // Nach „Konto löschen“ landet man hier (deleteAccountAction) und bekommt eine ruhige Bestätigung.
  const accountDeleted = guest && first(params.konto) === "geloescht";

  // Reiter: Mitglieder beginnen bei „Für dich“; Gäste sehen das Neueste (oder ?tab=resonanz).
  const wantedTab = TABS.find((tab) => tab === first(params.tab)) ?? null;
  const defaultTab: StreamTab = guest ? "neu" : "fuer-dich";
  const tab: StreamTab = wantedTab && !(guest && wantedTab === "fuer-dich") ? wantedTab : defaultTab;
  const explicitTab = tab === defaultTab ? null : tab;

  // Ansicht: die Adresse gilt vor dem Cookie.
  const queryView = parseView(first(params.ansicht));
  const view: DenkraumView = queryView ?? parseView(cookieStore.get(VIEW_COOKIE)?.value) ?? "blasen";

  const cursor = first(params.vor) ?? null;
  const own = listStream({ tab, viewer, cursor });
  // „Für dich“ ist leer, solange man niemandem und keinem Thema folgt: dann zeigt der Denkraum,
  // was gerade Resonanz findet.
  const quietHome = tab === "fuer-dich" && !cursor && own.posts.length === 0;
  const shownTab: StreamTab = quietHome ? "resonanz" : tab;
  // Nach dem Teilen wächst die neue Blase ins Feld: auf „Für dich“ steht Eigenes aus den letzten
  // 24 Stunden vorn – auch vor dem Ersatz nach Resonanz. Ob der Denkraum noch still ist, entscheidet
  // weiter die Auswahl ohne Eigenes, damit ein neues Mitglied die Einladung behält.
  const mine = viewer && tab === "fuer-dich" && !cursor ? listOwnRecent({ viewer }) : [];
  const page = withOwnFirst(quietHome ? listStream({ tab: "resonanz", viewer }) : own, mine);
  // Im stillen Denkraum steht Eigenes in einer eigenen kleinen Liste: Unter „Was gerade Resonanz
  // findet“ gehört nur, was die Überschrift sagt. Das Blasenfeld zeigt weiter beides zusammen.
  const ownQuiet = quietHome ? mine : [];
  const ownQuietIds = ownQuiet.map((post) => post.id);
  const listed = ownQuiet.length > 0 ? { posts: page.posts.filter((post) => !ownQuietIds.includes(post.id)), nextCursor: page.nextCursor } : page;

  const topics = listTopics(viewer?.id ?? null);
  const activeTopics = [...topics]
    .filter((topic) => topic.postCount > 0)
    .sort((a, b) => b.recentCount - a.recentCount || b.postCount - a.postCount)
    .slice(0, 5);
  const featured = getFeaturedEssay(viewer);
  const people = suggestPeople(viewer?.id ?? null, 3);

  const tabs = guest ? null : (
    <Tabs
      label="Auswahl im Denkraum"
      current={homeHref({ tab: explicitTab, view: queryView })}
      items={TABS.map((item) => ({ href: homeHref({ tab: item === defaultTab ? null : item, view: queryView }), label: TAB_LABELS[item] }))}
    />
  );
  const intro = guest ? (
    <>
      <p className="intro__claim">{site.claim}</p>
      <p className="intro__text">Originelle Gedanken als Blasen: kurz als Thinkle, lang als Essay, offen für Widerspruch. Je mehr Resonanz, desto größer die Blase.</p>
      <p className="intro__actions">
        <LinkButton href="/registrieren" variant="primary">
          Konto erstellen
        </LinkButton>
        <LinkButton href={loginHref("/")} variant="secondary">
          Anmelden
        </LinkButton>
      </p>
    </>
  ) : null;

  const emptyStream = cursor ? (
    <EmptyState as="h2" title="Hier geht es nicht weiter." text="Diese Stelle im Strom gibt es nicht mehr.">
      <LinkButton href={homeHref({ tab: explicitTab })}>Zum Anfang des Stroms</LinkButton>
    </EmptyState>
  ) : guest ? (
    <EmptyState as="h2" title="Hier ist noch Luft für den ersten Gedanken." text="Sobald jemand eine Thinkle teilt, steigt sie hier als Blase auf." />
  ) : (
    <EmptyState as="h2" title="Hier ist noch Luft für den ersten Gedanken." text="Sobald jemand eine Thinkle teilt, steigt sie hier als Blase auf. Den Anfang kannst du machen.">
      <LinkButton href="/neu" variant="primary" icon="plus">
        Neue Thinkle
      </LinkButton>
      <LinkButton href="/schreiben" icon="essay">
        Essay schreiben
      </LinkButton>
    </EmptyState>
  );

  return (
    <DenkraumViewProvider initial={view}>
      <Page
        title="Denkraum"
        titleMode="desktop"
        meta={<OnlineCount />}
        tools={<SearchForm />}
        split="home"
        asideOn="above"
        asideBleed
        asideLabel="Blasenfeld und Empfehlungen"
        className="page--denkraum"
        aside={
          <>
            {/* Auf iPhone und iPad steht das Feld über dem Strom – Leitsatz und Reiter also darüber. */}
            {guest ? <div className="intro intro--top">{intro}</div> : <div className="hometabs hometabs--top">{tabs}</div>}
            <FieldSpace titleId="feld-titel">
              <h2 className="visually-hidden" id="feld-titel">
                Thinkles als Blasen
              </h2>
              <BubbleField key={`${shownTab}:${cursor ?? ""}`} items={toBubbleItems(page.posts)} invite={{ href: "/neu" }} label="Thinkles als Blasen – je mehr Resonanz, desto größer" />
            </FieldSpace>
            <div className="extras">
              {featured ? (
                <SideBlock title="Essay der Woche">
                  <EssayMini post={featured} />
                </SideBlock>
              ) : null}
              {activeTopics.length > 0 ? (
                <SideBlock title="Themen" className="sideblock--themen">
                  <TopicList topics={activeTopics} />
                  <Link className="link sideblock__more" href="/themen">
                    Alle Themen
                  </Link>
                </SideBlock>
              ) : null}
              {people.length > 0 ? (
                <SideBlock title="Köpfe mit ähnlichen Themen">
                  <ul>
                    {people.map((person) => (
                      <PersonRow key={person.id} person={person} guest={guest} />
                    ))}
                  </ul>
                </SideBlock>
              ) : null}
            </div>
          </>
        }
      >
        {viewer ? (
          <>
            {/* Der Name des Links entsteht aus seinem Text („Thinkle erstellen: Was geht dir durch den Kopf?“) –
                so heißt er, wie er aussieht (Sprachsteuerung); Bild und Zeichen daneben werden nicht vorgelesen. */}
            <Link className="prompt" href="/neu">
              <Avatar name={viewer.displayName} userId={viewer.id} avatarVersion={viewer.avatarVersion} size={40} />
              <span className="prompt__text">
                <span className="visually-hidden">Thinkle erstellen: </span>Was geht dir durch den Kopf?
              </span>
              <span className="prompt__modes" aria-hidden="true">
                <span className="iconbtn" data-compose-art="text">
                  <Icon name="text" />
                </span>
                <span className="iconbtn" data-compose-art="audio">
                  <Icon name="mic" />
                </span>
                <span className="iconbtn" data-compose-art="video">
                  <Icon name="video" />
                </span>
              </span>
            </Link>
            <div className="hometabs hometabs--main">{tabs}</div>
          </>
        ) : (
          <>
            {accountDeleted ? <Notice tone="success">Dein Konto und alles, was du erstellt hast, sind gelöscht.</Notice> : null}
            <div className="intro intro--main">{intro}</div>
          </>
        )}

        <div className="viewbar">
          <ViewSwitch hrefs={{ blasen: homeHref({ tab: explicitTab, view: "blasen" }), strom: homeHref({ tab: explicitTab, view: "strom" }) }} />
          <BubbleViewNote className="viewbar__note">
            Je mehr Resonanz,
            <br />
            desto größer die Blase.
          </BubbleViewNote>
        </div>

        {quietHome ? (
          <>
            <EmptyState as="h2" align="start" className="quiet" title="Dein Denkraum ist noch still." text="Wähle Themen, die dich beschäftigen, und folge Köpfen – dann sammeln sich ihre Gedanken hier.">
              <LinkButton href="/willkommen" variant="primary">
                Themen wählen
              </LinkButton>
              <LinkButton href="/koepfe">Köpfe entdecken</LinkButton>
            </EmptyState>
            {ownQuiet.length > 0 ? (
              <>
                <h2 className="sectionlabel quiet__label">Gerade von dir geteilt</h2>
                <PostList key="eigenes" initial={{ posts: ownQuiet, nextCursor: null }} guest={guest} label="Gerade von dir geteilt" />
              </>
            ) : null}
            {listed.posts.length > 0 ? <h2 className="sectionlabel quiet__label">Was gerade Resonanz findet</h2> : null}
          </>
        ) : null}

        <PostList
          key={`${shownTab}:${cursor ?? ""}`}
          initial={listed}
          loadMore={loadStreamPage.bind(null, shownTab)}
          pageHref={homeHref({ tab: shownTab === defaultTab ? null : shownTab, view: queryView })}
          guest={guest}
          label={quietHome ? "Was gerade Resonanz findet" : `Strom: ${TAB_LABELS[shownTab]}`}
          empty={quietHome ? null : emptyStream}
          without={ownQuietIds}
        />
      </Page>
    </DenkraumViewProvider>
  );
}
