import type { Metadata } from "next";
import Link from "next/link";

import { Page } from "@/components/shell/page";
import { getOperator } from "@/components/text/operator";
import { LegalTemplateNote, OperatorBlock, TextBody, TextSection } from "@/components/text/text-page";
import { site } from "@/config/site";
import { getViewer } from "@/server/auth/viewer";

export const metadata: Metadata = {
  title: "Impressum",
  description: `Wer ${site.name} betreibt und wie du den Betreiber erreichst.`,
  alternates: { canonical: "/impressum" },
};

/** Vorlage: die Angaben kommen aus der Umgebung (LEGAL_NAME, LEGAL_ADDRESS, LEGAL_EMAIL). */
export default async function ImprintPage() {
  const viewer = await getViewer();
  const isAdmin = viewer?.isAdmin ?? false;
  const operator = getOperator();

  return (
    <Page title="Impressum" lead={`Wer ${site.name} betreibt und für die Plattform verantwortlich ist.`} width="text" className="page--text">
      <TextBody>
        <LegalTemplateNote show={isAdmin} />

        <TextSection id="anbieter" title="Anbieter">
          <OperatorBlock operator={operator} showSetup={isAdmin} />
        </TextSection>

        <TextSection id="kontakt" title="Kontakt">
          {operator.email ? (
            <p>
              Du erreichst den Betreiber per E-Mail unter <a href={`mailto:${operator.email}`}>{operator.email}</a>. An diese Adresse
              gehen auch Hinweise auf rechtswidrige Inhalte und Einwände gegen eine Entscheidung der Moderation.
            </p>
          ) : (
            <p>Eine Adresse für Anfragen, Hinweise auf rechtswidrige Inhalte und Einwände gegen Entscheidungen der Moderation ist noch nicht eingetragen.</p>
          )}
        </TextSection>

        <TextSection id="inhalte" title="Inhalte der Mitglieder">
          <p>
            Thinkles, Essays, Antworten und Aufnahmen stammen von den Mitgliedern, die sie veröffentlichen, und geben deren Ansichten
            wieder. Das gilt auch für KI-Beiträge: Für sie steht das Mitglied ein, das sie freigegeben hat.
          </p>
          <p>
            Wenn ein Beitrag gegen die <Link href="/richtlinien">Richtlinien</Link> oder gegen geltendes Recht verstößt, nutze
            „Melden“ am Beitrag oder am Profil{operator.email ? " oder schreib an die Adresse oben" : ""}. Jede Meldung sieht sich ein
            Mensch aus der Moderation an.
          </p>
        </TextSection>

        <TextSection id="verweise" title="Links auf andere Seiten">
          <p>
            Beiträge und Profile können auf Seiten außerhalb von {site.name} verweisen. Für deren Inhalte sind ihre Betreiber
            verantwortlich. Die Plattform selbst lädt keine Inhalte von fremden Servern.
          </p>
        </TextSection>
      </TextBody>
    </Page>
  );
}
