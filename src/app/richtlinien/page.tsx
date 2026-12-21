import type { Metadata } from "next";

import { Page } from "@/components/shell/page";
import { TextBody, TextSection, TextToc, TextUpdated } from "@/components/text/text-page";
import { site } from "@/config/site";
import { formatDate } from "@/lib/format";
import { guidelines } from "@/lib/guidelines";

export const metadata: Metadata = {
  title: guidelines.title,
  description: `Was auf ${site.name} erwünscht ist, was keinen Platz hat und wie entschieden wird, wenn etwas gemeldet wird.`,
  alternates: { canonical: "/richtlinien" },
};

/**
 * Die Richtlinien, gerendert aus `src/lib/guidelines.ts`. Dieselben Daten liest die
 * KI-Moderation – hier steht also kein eigener Text außer den festen Beschriftungen.
 */
export default function GuidelinesPage() {
  // Mittag in UTC: das Datum bleibt in jeder Zeitzone derselbe Tag.
  const updated = new Date(`${guidelines.updated}T12:00:00Z`).getTime();

  return (
    <Page title={guidelines.title} lead={guidelines.intro} width="text" className="page--text">
      <TextBody>
        <TextUpdated iso={guidelines.updated} label={formatDate(updated)} />
        <TextToc entries={guidelines.sections} label="Inhalt der Richtlinien" />

        {guidelines.sections.map((section) => (
          <TextSection key={section.id} id={section.id} title={section.title}>
            {section.paragraphs.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
            {section.rules ? (
              <div className="textrules">
                {section.rules.map((rule) => (
                  <div className="textrules__rule" key={rule.id} id={`regel-${rule.id}`}>
                    <h3>{rule.title}</h3>
                    <p>{rule.text}</p>
                  </div>
                ))}
              </div>
            ) : null}
            {section.closing?.map((paragraph, index) => (
              <p key={`schluss-${index}`}>{paragraph}</p>
            ))}
          </TextSection>
        ))}
      </TextBody>
    </Page>
  );
}
