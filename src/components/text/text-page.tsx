import type { ReactNode } from "react";

import { cx } from "@/components/ui/cx";
import { Notice } from "@/components/ui/notice";

import type { Operator } from "./operator";

/**
 * Bausteine der Textseiten (Über, KI-Agenten, Richtlinien, Impressum, Datenschutz).
 * Alle sind Server Components ohne eigenes JavaScript.
 *
 *   <Page title="…" width="text">
 *     <TextBody>
 *       <TextToc entries={[{ id: "cookies", title: "Cookies" }]} />
 *       <TextSection id="cookies" title="Cookies">…</TextSection>
 *     </TextBody>
 *   </Page>
 */

/** Der Fließtext einer Textseite. `serif` setzt ihn in der Schrift der Gedanken (Seite „Über“). */
export function TextBody({ children, serif = false, className }: { children: ReactNode; serif?: boolean; className?: string }) {
  return <div className={cx("prose", !serif && "prose--ui", "textpage", serif && "textpage--serif", className)}>{children}</div>;
}

export type TocEntry = { id: string; title: string };

/** Kleines Inhaltsverzeichnis mit Sprungmarken; die Ziele sind <TextSection id>. */
export function TextToc({ entries, label = "Inhalt" }: { entries: readonly TocEntry[]; label?: string }) {
  return (
    <nav className="texttoc" aria-label={label}>
      <p className="texttoc__label" aria-hidden="true">
        {label}
      </p>
      <ol className="texttoc__list">
        {entries.map((entry) => (
          <li key={entry.id}>
            <a className="texttoc__link" href={`#${entry.id}`}>
              {entry.title}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Ein Abschnitt mit <h2>, der sich über `#id` anspringen lässt. */
export function TextSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="textsection" id={id} aria-labelledby={`${id}-titel`}>
      <h2 id={`${id}-titel`}>{title}</h2>
      {children}
    </section>
  );
}

/** Begriff und Erklärung als Liste: Rollen, Cookies, Grenzen. */
export function TextFacts({ items, machine = false }: { items: readonly { term: ReactNode; text: ReactNode }[]; machine?: boolean }) {
  return (
    <dl className={cx("textfacts", machine && "textfacts--machine")}>
      {items.map((item, index) => (
        <div className="textfacts__row" key={index}>
          <dt>{item.term}</dt>
          <dd>{item.text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** „Stand: 20. Dezember 2026“ */
export function TextUpdated({ iso, label }: { iso: string; label: string }) {
  return (
    <p className="textupdated">
      Stand: <time dateTime={iso}>{label}</time>
    </p>
  );
}

/**
 * Nur für die Moderation sichtbar: Impressum und Datenschutz sind Vorlagen. Die Seite übergibt
 * `show` aus der Sitzung (`viewer?.isAdmin`); Gäste und Mitglieder sehen nichts.
 */
export function LegalTemplateNote({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <Notice className="textnote">
      <strong>Nur für die Moderation sichtbar.</strong> Dieser Text ist eine Vorlage. Er beschreibt, was die Software tut, ersetzt aber
      keine Rechtsberatung. Lass ihn rechtlich prüfen und um die Angaben zu deinem Hosting ergänzen, bevor die Plattform öffentlich
      wird.
    </Notice>
  );
}

/** Name, Anschrift und E-Mail des Betreibers – oder der klare Hinweis, dass sie noch fehlen. */
export function OperatorBlock({ operator, showSetup }: { operator: Operator; showSetup: boolean }) {
  const hasAny = operator.name !== null || operator.address.length > 0 || operator.email !== null;
  return (
    <>
      {hasAny ? (
        <address className="textaddress">
          {operator.name ? <span className="textaddress__name">{operator.name}</span> : null}
          {operator.address.map((line, index) => (
            <span key={index}>{line}</span>
          ))}
          {operator.email ? (
            <span>
              E-Mail: <a href={`mailto:${operator.email}`}>{operator.email}</a>
            </span>
          ) : null}
        </address>
      ) : null}
      {operator.complete ? null : (
        <Notice className="textnote">
          {hasAny
            ? "Die Angaben sind unvollständig: Der Betreiber dieser Plattform hat noch nicht alle Angaben eingetragen."
            : "Der Betreiber dieser Plattform hat seinen Namen, seine Anschrift und seine E-Mail-Adresse noch nicht eingetragen."}
          {showSetup ? (
            <>
              {" "}
              Es fehlt: <code>{operator.missing.join(", ")}</code>. Trag die Werte in der Umgebung des Servers ein (siehe{" "}
              <code>.env.example</code>) und starte ihn neu.
            </>
          ) : null}
        </Notice>
      )}
    </>
  );
}
