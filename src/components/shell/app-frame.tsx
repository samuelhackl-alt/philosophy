import "server-only";

import type { ReactNode } from "react";

import { ComposeProvider } from "@/components/compose/compose-provider";
import { Avatar } from "@/components/ui/avatar";
import { IconLink, LinkButton } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import type { Viewer } from "@/server/auth/viewer";
import { listTopicRefs, suggestTopicIds } from "@/server/topics";

import { AccountMenu, GuestMenu } from "./account-menu";
import { Brand, claim } from "./brand";
import { NavLink } from "./nav-link";
import { OnlineCount, UnreadBadge } from "./presence";
import { ThemeToggle } from "./theme";

type Destination = { href: string; label: string; icon: IconName; exact?: boolean; except?: string; unread?: boolean };

/** Ziele der Navigation links am Mac – für alle, dann für Mitglieder. */
function railDestinations(viewer: Viewer | null): Destination[] {
  const everyone: Destination[] = [
    { href: "/", label: "Denkraum", icon: "start", exact: true },
    { href: "/themen", label: "Themen", icon: "themen" },
    { href: "/koepfe", label: "Köpfe", icon: "koepfe", except: viewer ? `/koepfe/${viewer.username}` : undefined },
    { href: "/suche", label: "Suche", icon: "suche" },
  ];
  if (!viewer) return everyone;
  return [
    ...everyone,
    { href: "/mitteilungen", label: "Mitteilungen", icon: "mitteilungen", unread: true },
    { href: "/bibliothek", label: "Bibliothek", icon: "bibliothek" },
    { href: "/entwuerfe", label: "Entwürfe", icon: "entwuerfe" },
    ...(viewer.isAdmin ? [{ href: "/admin", label: "Moderation", icon: "moderation" } satisfies Destination] : []),
  ];
}

/** Die vier Ziele der Tab-Leiste; in der Mitte dazwischen sitzt „Neue Thinkle“. */
function tabDestinations(viewer: Viewer | null): [Destination, Destination, Destination, Destination] {
  return [
    { href: "/", label: "Denkraum", icon: "start", exact: true },
    { href: "/themen", label: "Themen", icon: "themen" },
    { href: "/koepfe", label: "Köpfe", icon: "koepfe", except: viewer ? `/koepfe/${viewer.username}` : undefined },
    viewer ? { href: "/mitteilungen", label: "Mitteilungen", icon: "mitteilungen", unread: true } : { href: "/anmelden", label: "Anmelden", icon: "anmelden" },
  ];
}

const footerLinks = [
  { href: "/ueber", label: "Über" },
  { href: "/richtlinien", label: "Richtlinien" },
  { href: "/ki", label: "KI-Agenten" },
  { href: "/impressum", label: "Impressum" },
  { href: "/datenschutz", label: "Datenschutz" },
];

/** Mac: Navigation links. */
function Rail({ viewer }: { viewer: Viewer | null }) {
  return (
    <header className="rail">
      <Brand />
      <p className="rail__claim">{claim}</p>
      <nav aria-label="Hauptnavigation">
        <ul className="rail__nav">
          {railDestinations(viewer).map((item) => (
            <li key={item.href}>
              <NavLink className="rail__link" href={item.href} exact={item.exact} except={item.except}>
                <Icon name={item.icon} />
                {item.label}
                {item.unread ? <UnreadBadge className="rail__badge" /> : null}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <LinkButton href="/neu" variant="primary" icon="plus" className="rail__create">
        Neue Thinkle
      </LinkButton>
      <NavLink className="rail__write" href="/schreiben">
        <Icon name="essay" />
        Essay schreiben
      </NavLink>
      <div className="rail__foot">
        {viewer ? (
          <AccountMenu
            viewer={viewer}
            compact
            align="start"
            side="up"
            triggerClassName="rail__me"
            triggerHasText
            trigger={
              <>
                <Avatar name={viewer.displayName} userId={viewer.id} avatarVersion={viewer.avatarVersion} />
                {/* Das Leerzeichen trennt Name und Zusatz, wenn der Auslöser vorgelesen wird. */}
                <span className="rail__me-text">
                  {viewer.displayName} <span>Konto und Darstellung</span>
                </span>
              </>
            }
          />
        ) : (
          <div className="rail__guest">
            <LinkButton href="/registrieren" variant="secondary" wide>
              Konto erstellen
            </LinkButton>
            <LinkButton href="/anmelden" variant="quiet">
              Anmelden
            </LinkButton>
          </div>
        )}
        <div className="rail__tools">
          <OnlineCount />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

/** iPhone und iPad: obere Leiste. */
function TopBar({ viewer }: { viewer: Viewer | null }) {
  return (
    <header className="topbar topbar--app">
      <Brand />
      <div className="topbar__tools">
        <OnlineCount />
        <IconLink icon="suche" label="Suche" href="/suche" />
        {viewer ? (
          <AccountMenu
            viewer={viewer}
            triggerClassName="iconbtn"
            trigger={<Avatar name={viewer.displayName} userId={viewer.id} avatarVersion={viewer.avatarVersion} />}
          />
        ) : (
          <GuestMenu />
        )}
      </div>
    </header>
  );
}

/** iPhone und iPad: untere Tab-Leiste mit „Neue Thinkle“ in der Mitte. */
function TabBar({ viewer }: { viewer: Viewer | null }) {
  const [first, second, third, fourth] = tabDestinations(viewer);
  const tab = (item: Destination) => (
    <NavLink className="tab" href={item.href} exact={item.exact} except={item.except}>
      <Icon name={item.icon} />
      {item.label}
      {item.unread ? <UnreadBadge className="tab__badge" /> : null}
    </NavLink>
  );
  return (
    <nav className="tabbar" aria-label="Hauptnavigation">
      {tab(first)}
      {tab(second)}
      <NavLink className="tab tab--create" href="/neu" aria-label="Neue Thinkle">
        <span className="create">
          <Icon name="plus" />
        </span>
      </NavLink>
      {tab(third)}
      {tab(fourth)}
    </nav>
  );
}

function SiteFooter() {
  return (
    <footer className="sitefoot">
      <p className="sitefoot__claim">{claim}</p>
      <nav aria-label="Über die Plattform">
        <ul className="sitefoot__links">
          {footerLinks.map((link) => (
            <li key={link.href}>
              <NavLink className="sitefoot__link" href={link.href}>
                {link.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </footer>
  );
}

/**
 * Der Rahmen der App um jede Seite: Navigation (links am Mac, oben und unten am iPhone),
 * <main id="main"> und die Fußzeile. Die Seite selbst kommt als <Page> hinein (page.tsx).
 * <ComposeProvider> hält den Composer bereit: Links auf /neu öffnen ihn bei Mitgliedern als Blatt.
 */
export function AppFrame({ viewer, children }: { viewer: Viewer | null; children: ReactNode }) {
  return (
    <ComposeProvider
      viewer={viewer ? { id: viewer.id, displayName: viewer.displayName, avatarVersion: viewer.avatarVersion } : null}
      topics={viewer ? listTopicRefs() : []}
      ownTopicIds={viewer ? suggestTopicIds(viewer.id, "", 6) : []}
    >
      <div className="shell">
        <Rail viewer={viewer} />
        <div className="frame">
          <TopBar viewer={viewer} />
          <main className="main" id="main" tabIndex={-1}>
            {children}
          </main>
          <SiteFooter />
        </div>
      </div>
      <TabBar viewer={viewer} />
    </ComposeProvider>
  );
}
