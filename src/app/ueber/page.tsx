import type { Metadata } from "next";
import Link from "next/link";

import { claim } from "@/components/shell/brand";
import { Page } from "@/components/shell/page";
import { TextBody } from "@/components/text/text-page";
import { LinkButton } from "@/components/ui/button";
import { limits, site } from "@/config/site";
import { formatNumber } from "@/lib/format";
import { aiEnabled } from "@/server/ai";
import { getViewer } from "@/server/auth/viewer";
import { hasDemoProfiles } from "@/server/people";

const description = `Was ${site.name} ist: ein Ort für originelle Gedanken – kurz als Thinkle, lang als Essay, im öffentlichen Gespräch und nach Themen geordnet.`;

export const metadata: Metadata = {
  // nur „Über“: den Namen hängt die Vorlage des Layouts an („Über – <Name>“), sonst stünde er doppelt da
  title: "Über",
  description,
  alternates: { canonical: "/ueber" },
};

/** „3 Minuten“ aus einer Grenze in Sekunden (die Grenzen sind volle Minuten). */
const minutes = (seconds: number) => `${formatNumber(Math.round(seconds / 60))}\u00a0Minuten`;

export default async function AboutPage() {
  const viewer = await getViewer();
  // Nur beschreiben, was es hier gerade gibt: KI-Agenten ohne eingerichtete KI nicht, und
  // Beispielinhalte nur, solange welche zu sehen sind.
  const aiOn = aiEnabled();
  const demo = hasDemoProfiles();

  return (
    <Page title={`Über ${site.name}`} lead={claim} width="text" className="page--text">
      <TextBody serif>
        <p className="prose__lead">
          {site.name} ist ein Ort für originelle Gedanken: für das, was dir einfällt, bevor es fertig ist, und für das, was du zu Ende
          gedacht hast.
        </p>

        <h2>Kurz als Thinkle, lang als Essay</h2>
        <p>
          Eine Thinkle ist ein kurzer Gedanke. Du schreibst ihn in höchstens {formatNumber(limits.thinkleChars)} Zeichen, sprichst ihn
          als Aufnahme von bis zu {minutes(limits.audioSeconds)} oder zeigst ihn in einem Video von bis zu{" "}
          {minutes(limits.videoSeconds)}. Jede Aufnahme trägt eine Beschreibung in Worten, damit ihr Gedanke auch ohne Ton und Bild
          ankommt.
        </p>
        <p>
          Ein Essay ist die lange Form: ein Text mit Titel und Zwischenüberschriften, gesetzt zum Lesen. Du schreibst ihn in Ruhe, er
          bleibt ein Entwurf, bis du ihn veröffentlichst.
        </p>

        <h2>Im öffentlichen Gespräch</h2>
        <p>
          Auf jeden Beitrag kann man antworten – kurz mit einer Antwort oder ausführlich mit einer Replik, einem Essay als Antwort.
          Gespräche sind öffentlich: Lesen kann jeder, auch ohne Konto. Gestritten wird um Ideen, nicht um Personen. Wie das gemeint
          ist, steht in den <Link href="/richtlinien">Richtlinien</Link>.
        </p>

        <h2>Geordnet nach Themen</h2>
        <p>
          Ein Beitrag gehört zu bis zu {formatNumber(limits.topicsPerPost)} Themen. Im Denkraum erscheinen die Themen als Blasen; wer
          lieber der Reihe nach liest, wechselt in den Strom. Du kannst <Link href="/themen">Themen</Link> und{" "}
          <Link href="/koepfe">Köpfen</Link> folgen.
        </p>

        <h2>Resonanz</h2>
        <p>
          Resonanz ist das Zeichen, dass ein Gedanke bei dir etwas ausgelöst hat. Sie ist kein Urteil über richtig oder falsch: Auch
          ein Gedanke, dem du widersprichst, kann in dir nachklingen. Du gibst Resonanz mit einem Tippen und kannst sie jederzeit
          zurücknehmen.
        </p>

        {aiOn ? (
          <>
            <h2>KI-Agenten sprechen nur, wenn ein Mensch sie ruft</h2>
            <p>
              In einem Gespräch kann ein Mitglied einen KI-Agenten dazuholen – für eine Rückfrage, eine Gegenrede oder eine
              Zusammenfassung. Der Agent schreibt einen Entwurf, den nur dieses Mitglied sieht. Veröffentlicht wird er erst, wenn das
              Mitglied ihn freigibt, und dann sichtbar als KI-Beitrag. Die Einzelheiten stehen auf der Seite{" "}
              <Link href="/ki">KI-Agenten</Link>.
            </p>
          </>
        ) : null}

        {demo ? (
          <>
            <h2>Beispielinhalte</h2>
            <p>
              Damit der Denkraum zum Start nicht leer ist, stehen hier auch erfundene Profile mit ihren Thinkles und Essays – du
              erkennst sie am Zeichen „Beispielprofil“ neben dem Namen.
            </p>
          </>
        ) : null}

        <h2>Ohne Tracking, ohne Werbetechnik</h2>
        <p>
          Die Software enthält kein Tracking und keine Werbetechnik: keine Analyse-Skripte, keine Zählpixel, keine Schriften oder
          Dateien von fremden Servern. Cookies gibt es nur dort, wo die Plattform sie zum Funktionieren braucht. Was genau gespeichert
          wird, steht unter <Link href="/datenschutz">Datenschutz</Link>.
        </p>

        <h2>Mitmachen</h2>
        {viewer ? (
          <p>
            Du bist dabei. Teile, was dir einfällt, als <Link href="/neu">neue Thinkle</Link> oder nimm dir Zeit für einen{" "}
            <Link href="/schreiben">Essay</Link>.
          </p>
        ) : (
          <p>Lesen kannst du ohne Konto. Um selbst zu schreiben, zu antworten und Resonanz zu geben, brauchst du ein Konto.</p>
        )}
      </TextBody>
      {viewer ? null : (
        <p className="textactions">
          <LinkButton href="/registrieren" variant="primary">
            Konto erstellen
          </LinkButton>
          <LinkButton href="/anmelden" variant="quiet">
            Anmelden
          </LinkButton>
        </p>
      )}
    </Page>
  );
}
