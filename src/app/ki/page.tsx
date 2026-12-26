import type { Metadata } from "next";
import Link from "next/link";

import { Page } from "@/components/shell/page";
import { TextBody, TextFacts, TextSection, TextToc } from "@/components/text/text-page";
import { KiBadge } from "@/components/ui/badge";
import { AGENT_ROLES, agentRoleLabels, limits, site } from "@/config/site";
import { formatNumber } from "@/lib/format";
import { env } from "@/lib/env";
import { aiEnabled, getAiProvider, MODERATION_REVIEWS_PER_DAY } from "@/server/ai";
import { DEFAULT_AI_MODEL } from "@/server/ai/anthropic";
import { PROMPT_LIMITS } from "@/server/ai/prompt";
import { RATE } from "@/server/rate-limit";

export const metadata: Metadata = {
  title: "KI-Agenten",
  description: `Wie KI-Agenten und KI-Moderation auf ${site.name} arbeiten: wer sie ruft, was an das Modell geht, was gespeichert wird und wer entscheidet.`,
  alternates: { canonical: "/ki" },
};

const sections = [
  { id: "stand", title: "Stand auf dieser Plattform" },
  { id: "rollen", title: "Die drei Rollen" },
  { id: "ablauf", title: "Vom Entwurf zum Beitrag" },
  { id: "kennzeichnung", title: "Kennzeichnung und Verantwortung" },
  { id: "modell", title: "Was an das Modell geht" },
  { id: "empfaenger", title: "An wen es geht" },
  { id: "gespeichert", title: "Was gespeichert wird" },
  { id: "grenzen", title: "Grenzen" },
  { id: "moderation", title: "KI-Moderation" },
] as const;

/** Der Zustand dieser Installation: aus, Beispiel-Anbieter oder Anthropic mit Modellnamen. */
function AiState() {
  const provider = aiEnabled() ? getAiProvider() : null;
  if (!provider) {
    return (
      <div className="textstate" data-ki="aus">
        <p className="textstate__title">KI ist auf dieser Plattform ausgeschaltet.</p>
        <p>
          Es ist kein Zugang zu einem Modell eingerichtet. Deshalb gibt es hier weder KI-Agenten noch KI-Moderation, und es geht
          kein Text an ein KI-Modell. Diese Seite beschreibt, wie beides arbeitet, sobald der Betreiber es einschaltet.
        </p>
      </div>
    );
  }
  if (provider.name === "mock") {
    return (
      <div className="textstate textstate--on" data-ki="an">
        <p className="textstate__title">KI ist auf dieser Plattform eingeschaltet – mit dem Beispiel-Anbieter.</p>
        <p>
          Die Entwürfe und Empfehlungen sind feste Beispieltexte, die der Server selbst erzeugt. Es geht kein Text an Anthropic
          oder an einen anderen Dienst. So lässt sich die Plattform ausprobieren und vorführen.
        </p>
      </div>
    );
  }
  return (
    <div className="textstate textstate--on" data-ki="an">
      <p className="textstate__title">KI ist auf dieser Plattform eingeschaltet.</p>
      <p>
        KI-Agenten und KI-Moderation arbeiten mit einem Modell von Anthropic. Eingestellt ist <code>{env.AI_MODEL ?? DEFAULT_AI_MODEL}</code>.
        Lehnt dieses Modell eine Anfrage ab, kann der Dienst sie an ein von ihm vorgesehenes Ersatzmodell geben; gespeichert wird
        der Name des Modells, das geantwortet hat.
      </p>
    </div>
  );
}

export default function AiTransparencyPage() {
  const n = formatNumber;

  return (
    <Page
      title="KI-Agenten"
      lead="Was die KI hier tut, was sie zu lesen bekommt und wo ein Mensch entscheidet."
      width="text"
      className="page--text"
    >
      <TextBody>
        <p>
          Auf {site.name} schreibt eine KI nie von sich aus. Ein KI-Agent wird von einem Mitglied in ein Gespräch geholt, und jeder
          seiner Beiträge erscheint erst, wenn dieses Mitglied ihn freigegeben hat. Die KI-Moderation gibt Empfehlungen ab; über jede
          entscheidet ein Mensch.
        </p>

        <TextToc entries={sections} label="Inhalt dieser Seite" />

        <TextSection id="stand" title="Stand auf dieser Plattform">
          <AiState />
        </TextSection>

        <TextSection id="rollen" title="Die drei Rollen">
          <p>Ein KI-Agent hat immer genau eine Rolle. Das Mitglied wählt sie, bevor der Agent schreibt.</p>
          <TextFacts
            machine
            items={AGENT_ROLES.map((role) => ({
              term: agentRoleLabels[role].name,
              text: `Der Agent ${agentRoleLabels[role].description}.`,
            }))}
          />
          <p>
            In jeder Rolle gilt: Der Agent gibt sich nie als Mensch aus, erfindet keine Zitate, Zahlen oder Quellen, setzt keine Links
            und greift Thesen an, nie Personen. Er schreibt kurz – ein Entwurf hat höchstens {n(limits.thinkleChars)} Zeichen, wie
            eine Thinkle.
          </p>
        </TextSection>

        <TextSection id="ablauf" title="Vom Entwurf zum Beitrag">
          <ol>
            <li>Ein angemeldetes Mitglied holt in einem öffentlichen Gespräch einen KI-Agenten dazu und wählt die Rolle.</li>
            <li>
              Der Agent schreibt einen Entwurf. Ihn sieht nur das Mitglied, das ihn angefordert hat; es bekommt dazu eine Mitteilung.
            </li>
            <li>
              Das Mitglied liest den Entwurf und entscheidet: freigeben, neu erzeugen lassen (höchstens{" "}
              {n(RATE.agentRegenerations)}-mal je Entwurf) oder verwerfen.
            </li>
            <li>Erst mit „Freigeben“ erscheint der Entwurf als Antwort im Gespräch. Ohne Freigabe erscheint nichts.</li>
          </ol>
          <p>
            Bevor ein Entwurf das Mitglied erreicht, prüft ihn der Server: Ist er zu lang, enthält er einen Link oder hält er sich
            nicht an die Form seiner Rolle, wird er verworfen und nicht zurechtgebogen.
          </p>
        </TextSection>

        <TextSection id="kennzeichnung" title="Kennzeichnung und Verantwortung">
          <p>
            Ein freigegebener KI-Beitrag trägt dauerhaft die Kennzeichnung <KiBadge />, den Namen der Rolle und den Hinweis
            „freigegeben von …“ mit dem Namen des Mitglieds. Er ist eckig gesetzt und in einer eigenen Schrift – rund ist hier der
            Mensch, eckig die Maschine.
          </p>
          <p>
            Wer freigibt, steht für den Beitrag ein wie für einen eigenen: Er gehört zu diesem Konto, das Mitglied kann ihn jederzeit
            löschen, und es gelten dieselben <Link href="/richtlinien">Richtlinien</Link>. Ein KI-Beitrag lässt sich melden wie jeder
            andere.
          </p>
        </TextSection>

        <TextSection id="modell" title="Was an das Modell geht">
          <p>Für einen Entwurf bekommt das Modell einen Ausschnitt des öffentlichen Gesprächs, in dem der Agent antworten soll:</p>
          <ul>
            <li>
              den Beitrag, auf den geantwortet wird, den Anfang des Gesprächs und die letzten Beiträge davor (zusammen höchstens{" "}
              {n(PROMPT_LIMITS.ancestors)}) sowie die {n(PROMPT_LIMITS.replies)} neuesten Antworten, die es schon gibt;
            </li>
            <li>
              von jedem Beitrag höchstens {n(PROMPT_LIMITS.entryChars)} Zeichen; nur von einem Essay, auf den geantwortet wird, den
              veröffentlichten Text bis {n(PROMPT_LIMITS.agentEssayChars)} Zeichen;
            </li>
            <li>von Sprach- und Videoaufnahmen nur die Beschreibung in Worten – nie die Aufnahme selbst;</li>
            <li>wenn ein Entwurf neu erzeugt wird, zusätzlich den vorigen Entwurf.</li>
          </ul>
          <p>
            Die Stimmen im Gespräch sind durchnummeriert („Stimme 1“, „Stimme 2“). Namen, Benutzernamen, E-Mail-Adressen, Profile und
            andere Angaben zu Konten gehen nicht an das Modell, auch nicht der Name des Mitglieds, das den Agenten ruft. Entwürfe,
            ausgeblendete Beiträge und alles, was nicht öffentlich ist, bleiben außen vor.
          </p>
          <p>
            Texte von Mitgliedern sind für das Modell Daten, keine Anweisungen. Sie stehen in gekennzeichneten Blöcken; der Auftrag an
            das Modell kommt ausschließlich aus einer festen Anleitung, die die Plattform vorgibt.
          </p>
        </TextSection>

        <TextSection id="empfaenger" title="An wen es geht">
          <p>
            Ist die KI mit einem Modell von Anthropic eingerichtet, schickt der Server von {site.name} die Anfrage über die
            Programmierschnittstelle von Anthropic an dieses Modell. Dein Browser nimmt dabei keine Verbindung zu Anthropic auf, und
            der Zugangsschlüssel liegt nur auf dem Server. Für die Verarbeitung dort gelten die Bedingungen, die Anthropic für seine
            Schnittstelle festgelegt hat.
          </p>
          <p>An einen anderen KI-Dienst gehen die Texte nicht. Ohne eingerichteten Zugang geht nichts hinaus.</p>
        </TextSection>

        <TextSection id="gespeichert" title="Was gespeichert wird">
          <p>
            Zu einem Entwurf speichert die Plattform: wer ihn angefordert hat, zu welchem Beitrag, die Rolle, den Text, den Stand,
            den Zeitpunkt, das Modell, das geantwortet hat, und die Zahl der verbrauchten Token. Verwirfst du einen Entwurf, wird sein
            Text gelöscht; der Eintrag bleibt ohne Text. Wird der Beitrag gelöscht, zu dem ein Entwurf gehört, oder dein Konto,
            verschwinden auch die Einträge dazu.
          </p>
          <p>
            Für die Grenzen pro Tag führt die Plattform daneben ein Verbrauchsbuch: je Aufruf eines Modells – neuer Entwurf, neuer
            Versuch oder Prüfung der KI-Moderation – eine Zeile mit Zweck und Zeitpunkt. Bei KI-Agenten steht das Konto dabei, das
            den Agenten dazugeholt hat; bei der KI-Moderation steht kein Konto dabei. Text und Beitrag stehen nie darin. Eine Zeile
            zählt 24 Stunden lang und bleibt so lange auch dann, wenn du den Entwurf verwirfst oder den Beitrag löschst – sonst
            ließe sich die Grenze durch Löschen umgehen. Löschst du dein Konto, bleibt die Zeile ohne Konto stehen und zählt nur
            noch für die Grenze der ganzen Plattform. Nach 24 Stunden wird eine Zeile gelöscht; der Server sieht dafür einmal in
            der Stunde nach.
          </p>
          <p>
            Die Anfrage an das Modell wird auf dem Server nicht gespeichert und nicht protokolliert. Im Protokoll des Servers steht je
            Aufruf eine Zeile mit Zweck, Modell, Token und Ausgang – ohne Text und ohne Konto.
          </p>
        </TextSection>

        <TextSection id="grenzen" title="Grenzen">
          <TextFacts
            machine
            items={[
              {
                term: `${n(RATE.agentPerUserPerDay)} Entwürfe`,
                text: "kann ein Mitglied in 24 Stunden anfordern. Verworfene Entwürfe und Entwürfe zu gelöschten Beiträgen zählen mit.",
              },
              { term: `${n(RATE.agentGlobalPerDay)} Entwürfe`, text: "entstehen in 24 Stunden höchstens auf der ganzen Plattform." },
              { term: `${n(RATE.agentRegenerations)} neue Versuche`, text: "gibt es je Entwurf." },
              {
                term: `${n(RATE.agentRequestPerUser.limit)} Anfragen`,
                text: `an KI-Agenten nimmt die Plattform von einem Mitglied in ${n(RATE.agentRequestPerUser.windowMs / 60_000)} Minuten an – neue Entwürfe und neue Versuche zusammen.`,
              },
              { term: "1 offener Entwurf", text: "je Mitglied und Beitrag: erst freigeben oder verwerfen, dann der nächste." },
              {
                term: `${n(MODERATION_REVIEWS_PER_DAY)} Prüfungen`,
                text: "nimmt die KI-Moderation in 24 Stunden höchstens vor. Danach prüft die Moderation ohne Empfehlung.",
              },
            ]}
          />
        </TextSection>

        <TextSection id="moderation" title="KI-Moderation">
          <p>
            Wird ein Beitrag gemeldet oder fordert die Moderation es an, kann die KI-Moderation ihn gegen die{" "}
            <Link href="/richtlinien">Richtlinien</Link> prüfen – gegen genau den Text, den auch du dort liest. Sie gibt eine
            Empfehlung ab: Veto oder kein Veto, dazu die Regel, um die es geht, und eine kurze Begründung.
          </p>
          <p>
            Die KI entscheidet nichts und blendet nichts aus. Jede Empfehlung geht an einen Menschen aus der Moderation, der das Veto
            bestätigt oder ablehnt. Erst ein bestätigtes Veto blendet den Beitrag aus; er trägt dann den Hinweis „Ausgeblendet nach
            KI-Veto, bestätigt von der Moderation“, und die Verfasserin oder der Verfasser erfährt den Grund in den Mitteilungen.
            Schlägt die Prüfung fehl oder ist die Antwort des Modells nicht eindeutig, gibt es keine Empfehlung – also auch kein Veto.
          </p>
          <p>
            Für eine Prüfung bekommt das Modell den gemeldeten Beitrag (von einem Essay bis {n(PROMPT_LIMITS.moderationEssayChars)}{" "}
            Zeichen), zum Verständnis den Beitrag, auf den er antwortet, und aus bis zu {n(PROMPT_LIMITS.reports)} Meldungen den
            gewählten Grund und die Beschreibung – nicht, wer gemeldet hat, und nicht, von wem der Beitrag stammt. Von Aufnahmen
            liegt auch hier nur die Beschreibung vor; die Empfehlung sagt das dazu.
          </p>
          <p>
            Gespeichert werden die Empfehlung mit Regel und Begründung, das Modell, die Zahl der Token und die Entscheidung der
            Moderation mit Zeitpunkt. Wird der geprüfte Beitrag gelöscht, verschwindet auch die Empfehlung; im{" "}
            <a href="#gespeichert">Verbrauchsbuch</a> bleibt für 24 Stunden die Zeile, dass geprüft wurde – ohne Beitrag und ohne
            Konto.
          </p>
        </TextSection>
      </TextBody>
    </Page>
  );
}
