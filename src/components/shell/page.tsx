import Link from "next/link";
import type { ReactNode } from "react";

import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";

type PageProps = {
  children: ReactNode;

  /**
   * Seitentitel (<h1>). Ohne `title` bringt die Seite ihre eigene <h1> mit – jede Seite hat
   * genau eine.
   */
  title?: string;
  /**
   * Wo der Titel zu sehen ist: "visible" überall (Standard) · "desktop" nur am Mac, am iPhone
   * nur für Screenreader (wenn die Seite dort keinen Platz für einen Titel hat, z. B. der
   * Denkraum) · "hidden" nirgends sichtbar.
   */
  titleMode?: "visible" | "desktop" | "hidden";
  /** kurzer Satz unter dem Titel */
  lead?: ReactNode;
  /** direkt neben dem Titel, z. B. <OnlineCount /> */
  meta?: ReactNode;
  /** rechts im Seitenkopf: Suche, Knöpfe */
  tools?: ReactNode;

  /**
   * „Zurück“-Link. Am iPhone ersetzt er die obere Leiste (Marke, Suche), am Mac steht er
   * über der Spalte.
   */
  back?: { href: string; label: string };
  /** rechts neben dem Zurück-Link, z. B. ein Menü „Mehr“ */
  backTools?: ReactNode;

  /** Inhalt der Seitenspalte (am Mac rechts, mitlaufend). Blöcke darin: <SideBlock>. */
  aside?: ReactNode;
  /** Was die Seitenspalte ist („Rund um diese Thinkle“) – wird vorgelesen */
  asideLabel?: string;
  /**
   * Die Seitenspalte auf iPhone und iPad: "below" unter dem Inhalt (Standard) · "above"
   * darüber (Blasenfeld im Denkraum) · "desktop" gar nicht. Bei "above" steht der Seitenkopf
   * (Titel, `meta`, `tools`) im Dokument vor der Seitenspalte, damit Überschrift und Fokus in
   * jeder Breite mit ihm beginnen; am Mac setzt ihn das Raster über die Hauptspalte. Gedacht für
   * `titleMode="desktop"` – ein am iPhone sichtbarer Kopf stünde dort über der Seitenspalte.
   */
  asideOn?: "below" | "above" | "desktop";
  /** Seitenspalte ohne Seitenrand (für das Blasenfeld, das bis an den Rand reicht) */
  asideBleed?: boolean;

  /**
   * Breite der Hauptspalte am Mac: "column" 620 px, die Lesespalte des Stroms (Standard) ·
   * "wide" alles neben der Navigation · "text" 680 px für Textseiten · "form" 420 px und
   * mittig für Anmelden und ähnliche Formulare. Mit `aside` ist die Hauptspalte immer 620 px.
   */
  width?: "column" | "wide" | "text" | "form";
  /** nur mit `aside`: "home" gibt der Seitenspalte mehr Platz (Denkraum) */
  split?: "default" | "home";

  /**
   * Wie viel Rahmen die Seite braucht: "app" alles (Standard) · "sub" Unterseite: am iPhone
   * ohne Tab-Leiste, z. B. für eine Antwortleiste am unteren Rand (braucht `back`) · "bare"
   * ganz ohne Navigation: Leseansicht, Schreiben (mit `back`).
   */
  chrome?: "app" | "sub" | "bare";
  /** Hauptspalte ohne Seitenrand; die Seite setzt ihre Ränder dann selbst */
  bleed?: boolean;
  /** zusätzliche Klasse an der Hülle (.page), z. B. "page--essay" */
  className?: string;
};

/**
 * Der Rahmen jeder Seite: Kopf, Hauptspalte, bei Bedarf Seitenspalte. Jede page.tsx gibt
 * genau eine <Page> zurück; <main>, Navigation und Fußzeile kommen aus dem Root-Layout.
 *
 *   <Page title="Themen" lead="…" tools={<SearchForm />}>…</Page>
 *   <Page title="Anmelden" width="form">…</Page>
 *   <Page back={{ href: "/", label: "Denkraum" }} chrome="sub" aside={…} asideOn="desktop">…</Page>
 */
export function Page({
  children,
  title,
  titleMode = "visible",
  lead,
  meta,
  tools,
  back,
  backTools,
  aside,
  asideLabel,
  asideOn = "below",
  asideBleed = false,
  width = "column",
  split = "default",
  chrome = "app",
  bleed = false,
  className,
}: PageProps) {
  const side = aside ? (
    <aside className={cx("sidecol", `sidecol--${asideOn === "desktop" ? "desk" : asideOn}`, asideBleed && "sidecol--bleed")} aria-label={asideLabel}>
      {aside}
    </aside>
  ) : null;
  // Seitenspalte über dem Inhalt: der Kopf geht ihr im Dokument voraus (Überschriften in
  // Reihenfolge, der Sprunglink landet bei Titel und Suche statt in der rechten Spalte).
  const headFirst = Boolean(side) && asideOn === "above";
  const head =
    title && titleMode === "hidden" && !meta && !tools && !lead ? (
      <h1 className="visually-hidden">{title}</h1>
    ) : title ? (
      <header className={cx("pagehead", titleMode === "desktop" && "pagehead--desk")}>
        <h1 className={cx("pagehead__title", titleMode === "hidden" && "visually-hidden")}>{title}</h1>
        {meta}
        {tools ? <div className="pagehead__tools">{tools}</div> : null}
        {lead ? <p className="pagehead__lead">{lead}</p> : null}
      </header>
    ) : null;

  return (
    <div className={cx("page", `page--${chrome}`, aside ? "page--split" : `page--${width}`, Boolean(aside) && split === "home" && "page--home", className)}>
      {back ? (
        <header className="topbar topbar--sub">
          <Link className="backlink" href={back.href}>
            <Icon name="zurueck" />
            <span className="backlink__label">{back.label}</span>
          </Link>
          {backTools ? <div className="topbar__tools">{backTools}</div> : null}
        </header>
      ) : null}
      <div className="page__grid">
        {headFirst ? head : null}
        {headFirst ? side : null}
        <div className="maincol">
          {headFirst ? null : head}
          {bleed ? children : <div className="page__body">{children}</div>}
        </div>
        {headFirst ? null : side}
      </div>
    </div>
  );
}

/** Ein Block der Seitenspalte: kleine Überschrift, darunter der Inhalt. */
export function SideBlock({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cx("sideblock", className)}>
      <h2 className="sectionlabel">{title}</h2>
      {children}
    </section>
  );
}
