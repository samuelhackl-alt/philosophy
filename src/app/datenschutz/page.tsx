import type { Metadata } from "next";
import Link from "next/link";

import { Page } from "@/components/shell/page";
import { getOperator } from "@/components/text/operator";
import { LegalTemplateNote, OperatorBlock, TextBody, TextFacts, TextSection, TextToc } from "@/components/text/text-page";
import { site } from "@/config/site";
import { env, isProduction } from "@/lib/env";
import { aiEnabled, getAiProvider } from "@/server/ai";
import { getViewer } from "@/server/auth/viewer";
import { mailIsConfigured, mailIsLoggedForModeration } from "@/server/mail";

export const metadata: Metadata = {
  title: "Datenschutz",
  description: `Welche Daten ${site.name} speichert, wozu und wie lange – und wie du dein Konto mit allen Inhalten löschst.`,
  alternates: { canonical: "/datenschutz" },
};

const sections = [
  { id: "kurz", title: "Das Wichtigste in Kürze" },
  { id: "verantwortlich", title: "Verantwortlich" },
  { id: "konto", title: "Konto und Anmeldung" },
  { id: "cookies", title: "Cookies" },
  { id: "beitraege", title: "Beiträge und alles, was du hier tust" },
  { id: "aufnahmen", title: "Sprach- und Videoaufnahmen" },
  { id: "anwesenheit", title: "Anwesenheit" },
  { id: "email", title: "E-Mails" },
  { id: "ki", title: "KI-Agenten und KI-Moderation" },
  { id: "dritte", title: "Kein Tracking, keine fremden Server" },
  { id: "protokolle", title: "Schutz vor Missbrauch und Protokolle" },
  { id: "loeschen", title: "Löschen" },
  { id: "rechte", title: "Deine Rechte" },
] as const;

/**
 * Vorlage einer Datenschutzerklärung. Jede Aussage beschreibt, was die Software tut – wer hier
 * etwas ändert, prüft es am Code (Stellen: src/server/auth, presence.ts, media/, ai/, mail.ts,
 * rate-limit.ts, src/proxy.ts). Was vom Hosting abhängt, ist als solches benannt.
 */
export default async function PrivacyPage() {
  const viewer = await getViewer();
  const isAdmin = viewer?.isAdmin ?? false;
  const operator = getOperator();
  const provider = aiEnabled() ? getAiProvider() : null;
  // Wohin eine E-Mail der Plattform geht (siehe `sendMail`): an den Mailserver, beim Ausprobieren
  // vollständig ins Protokoll, oder – im Betrieb ohne Versand – nirgendwohin.
  const mail = mailIsConfigured() ? "smtp" : isProduction && env.MAIL_LOG_LINKS !== "1" ? "none" : "log";

  return (
    <Page
      title="Datenschutz"
      lead={`Welche Daten ${site.name} speichert, wozu und wie lange.`}
      width="text"
      className="page--text"
    >
      <TextBody>
        <LegalTemplateNote show={isAdmin} />
        <TextToc entries={sections} label="Inhalt der Datenschutzerklärung" />

        <TextSection id="kurz" title="Das Wichtigste in Kürze">
          <ul>
            <li>Lesen kannst du ohne Konto. Dabei entsteht kein Profil über dich.</li>
            <li>Es gibt kein Tracking, keine Werbetechnik und keine Verbindung deines Browsers zu fremden Servern.</li>
            <li>Cookies gibt es nur drei, und nur solche, die die Plattform zum Funktionieren braucht. Deshalb gibt es kein Cookie-Banner.</li>
            <li>Was du veröffentlichst, ist öffentlich. Dein Konto kannst du jederzeit selbst löschen, mit allen Inhalten.</li>
          </ul>
        </TextSection>

        <TextSection id="verantwortlich" title="Verantwortlich">
          <p>Verantwortlich für die Verarbeitung deiner Daten auf dieser Plattform ist ihr Betreiber:</p>
          <OperatorBlock operator={operator} showSetup={isAdmin} />
        </TextSection>

        <TextSection id="konto" title="Konto und Anmeldung">
          <p>
            Für ein Konto speichert die Plattform deine E-Mail-Adresse, deinen Benutzernamen, deinen Anzeigenamen und dein Passwort.
            Das Passwort wird nicht im Klartext gespeichert, sondern nur als Prüfwert (scrypt), aus dem es sich nicht zurückrechnen
            lässt. Hinzu kommen der Zeitpunkt, zu dem das Konto angelegt wurde, und ob die E-Mail-Adresse bestätigt ist.
          </p>
          <p>
            Freiwillig sind ein Profilbild, eine Kurzzeile, eine Biografie und eine Website. Diese Angaben sind wie Benutzername
            und Anzeigename öffentlich. Deine E-Mail-Adresse ist es nicht.
          </p>
          <p>
            Mit jeder Anmeldung beginnt eine Sitzung. Gespeichert werden dazu ein Prüfwert des Sitzungs-Cookies, die Kennung deines
            Browsers (damit du in den Einstellungen erkennst, wo du angemeldet bist), der Beginn und die letzte Nutzung. Eine Sitzung
            endet, wenn du dich abmeldest, und läuft 30 Tage nach der letzten Nutzung ab. Die Plattform speichert dabei keine
            IP-Adresse.
          </p>
          <p>Diese Daten sind nötig, damit du ein Konto führen und unter deinem Namen veröffentlichen kannst.</p>
        </TextSection>

        <TextSection id="cookies" title="Cookies">
          <p>Die Plattform setzt höchstens diese drei Cookies. Keines dient der Auswertung deines Verhaltens.</p>
          <TextFacts
            items={[
              {
                term: <code>sid</code>,
                text: "Hält dich angemeldet. Wird erst beim Anmelden gesetzt, ist für Skripte nicht lesbar und wird beim Abmelden gelöscht. Im Betrieb über HTTPS heißt es „__Host-sid“. Das Cookie bleibt höchstens 180 Tage im Browser; gültig ist es nur, solange die Sitzung läuft.",
              },
              {
                term: <code>theme</code>,
                text: "Merkt sich, ob du die helle oder die dunkle Darstellung gewählt hast. Wird nur gesetzt, wenn du eine wählst, und bleibt ein Jahr. Mit „System“ wird es wieder gelöscht.",
              },
              {
                term: <code>ansicht</code>,
                text: "Merkt sich, ob du den Denkraum als Blasen oder als Strom siehst. Wird nur gesetzt, wenn du umschaltest, und bleibt ein Jahr.",
              },
            ]}
          />
          <p>
            Weil diese Cookies für die Funktionen nötig sind, die du selbst aufrufst, braucht es keine Einwilligung und kein Banner.
            Andere Speicher deines Browsers benutzt die Plattform nicht dauerhaft: Eine angefangene Thinkle liegt nur im
            Arbeitsspeicher der geöffneten Seite und ist nach dem Neuladen fort.
          </p>
        </TextSection>

        <TextSection id="beitraege" title="Beiträge und alles, was du hier tust">
          <p>
            Thinkles, Essays und Antworten, die du veröffentlichst, werden mit ihren Themen und dem Zeitpunkt gespeichert und sind
            öffentlich – mit deinem Namen, auch für Gäste, Suchmaschinen und im Feed der Essays. Entwürfe von Essays liegen auf dem
            Server, damit du auf jedem Gerät weiterschreiben kannst; sehen kannst sie nur du.
          </p>
          <p>
            Gespeichert wird außerdem, wem und welchen Themen du folgst, wem du Resonanz gegeben hast, was in deiner Bibliothek
            liegt und welche Mitteilungen du bekommen hast. Suchanfragen werden beantwortet, aber nicht gespeichert.
          </p>
          <p>
            Wenn du etwas meldest, werden der Grund, deine Beschreibung und dein Konto als Absender gespeichert, damit die Moderation
            nachfragen und entscheiden kann. Die gemeldete Person erfährt nicht, von wem die Meldung stammt. Blendet die Moderation
            einen Beitrag aus, wird der Grund dazu gespeichert und der Verfasserin oder dem Verfasser mitgeteilt.
          </p>
        </TextSection>

        <TextSection id="aufnahmen" title="Sprach- und Videoaufnahmen">
          <p>
            Eine Aufnahme entsteht in deinem Browser, nachdem du ihm den Zugriff auf Mikrofon oder Kamera erlaubt hast. Erst wenn du
            sie hochlädst, erreicht sie den Server. Dort wird sie geprüft und in ein einheitliches Format umgewandelt. Dabei werden
            die Metadaten der Datei entfernt, zum Beispiel Angaben zu Gerät, Ort und Aufnahmezeit; die ursprüngliche Datei wird
            danach gelöscht.
          </p>
          <p>
            Gespeichert bleiben die umgewandelte Aufnahme, bei Videos ein Vorschaubild, bei Sprachaufnahmen der Verlauf der
            Lautstärke für die Anzeige, außerdem Dauer und Größe. Die Dateien liegen auf dem Server der Plattform, nicht bei einem
            fremden Dienst, und werden von dort abgespielt. Eine Aufnahme, die du hochlädst, aber nicht veröffentlichst, wird
            gelöscht, sobald sie älter als 24 Stunden ist; der Server sieht dafür einmal in der Stunde nach. Mehr als fünf solcher
            Aufnahmen bleiben je Konto nicht liegen: Kommt eine weitere dazu, werden die ältesten sofort gelöscht.
          </p>
          <p>Die Stimme und das Bild einer veröffentlichten Aufnahme sind öffentlich wie der Beitrag, zu dem sie gehört.</p>
        </TextSection>

        <TextSection id="anwesenheit" title="Anwesenheit">
          <p>
            Die Plattform zeigt, wie viele Menschen gerade da sind und wie viele denselben Beitrag offen haben. Dafür meldet sich
            dein Browser alle 30 Sekunden beim Server, solange die Seite im Vordergrund geöffnet ist.
          </p>
          <p>
            Bist du angemeldet, wird dazu dein Konto mit dem Zeitpunkt der letzten Meldung und dem Beitrag gespeichert, den du gerade
            offen hast. Als Gast zählst du über einen Zufallswert, den dein Browser nur im Arbeitsspeicher der geöffneten Seite hält:
            Er steht in keinem Cookie, ist nach dem Neuladen ein anderer und lässt sich keinem Gerät zuordnen; der Server speichert
            davon nur einen Prüfwert.
          </p>
          <p>
            „Gerade da“ heißt: in den letzten 75 Sekunden gemeldet. Schließt du als Gast die Seite oder lädst sie neu, meldet dein
            Browser das, und dein Eintrag wird sofort gelöscht. Alle übrigen Einträge werden gelöscht, wenn sie älter als zehn
            Minuten sind: binnen etwa einer Minute, solange jemand die Plattform geöffnet hat, sonst spätestens beim nächsten
            stündlichen Aufräumen des Servers. Ein Verlauf deiner Besuche entsteht nicht.
          </p>
        </TextSection>

        <TextSection id="email" title="E-Mails">
          <p>
            Die Plattform schreibt dir nur aus zwei Anlässen: damit du deine E-Mail-Adresse bestätigst, und wenn du dein Passwort
            zurücksetzen willst. Der Link in der Bestätigung gilt drei Tage, der zum Zurücksetzen eine Stunde; in der Datenbank
            steht jeweils nur ein Prüfwert des Links. Es gibt keinen Newsletter und keine Benachrichtigungen per E-Mail.
          </p>
          {mail === "smtp" ? (
            <p>Verschickt werden die E-Mails über den Mailserver, den der Betreiber eingerichtet hat.</p>
          ) : mail === "none" ? (
            <p>
              Auf dieser Plattform ist der E-Mail-Versand noch nicht eingerichtet: Es geht keine E-Mail hinaus, und du kannst deine
              Adresse noch nicht bestätigen und dein Passwort nicht zurücksetzen.{" "}
              {mailIsLoggedForModeration()
                ? "Nur Nachrichten an die Adressen der Moderation schreibt der Server samt Link in sein Protokoll, damit sich die Plattform einrichten lässt. "
                : null}
              Sobald der Betreiber den Versand einrichtet, gehen die E-Mails über seinen Mailserver.
            </p>
          ) : (
            <p>
              Auf dieser Plattform ist kein E-Mail-Versand eingerichtet; sie läuft zum Ausprobieren. Statt eine E-Mail zu
              verschicken, schreibt der Server die Nachricht samt Adresse und Link in sein Protokoll.
            </p>
          )}
        </TextSection>

        <TextSection id="ki" title="KI-Agenten und KI-Moderation">
          {provider === null ? (
            <p>
              Auf dieser Plattform ist die KI ausgeschaltet. Es geht kein Text an ein KI-Modell. Der folgende Absatz beschreibt, was
              gilt, wenn der Betreiber sie einschaltet.
            </p>
          ) : provider.name === "mock" ? (
            <p>
              Auf dieser Plattform läuft die KI mit dem Beispiel-Anbieter: Die Texte erzeugt der Server selbst, es geht nichts an
              einen anderen Dienst. Der folgende Absatz beschreibt, was gilt, wenn der Betreiber ein Modell von Anthropic einrichtet.
            </p>
          ) : (
            <p>Auf dieser Plattform ist die KI eingeschaltet und arbeitet mit einem Modell von Anthropic.</p>
          )}
          <p>
            Holt ein Mitglied einen KI-Agenten in ein Gespräch oder prüft die KI-Moderation einen gemeldeten Beitrag, schickt der
            Server den dafür nötigen öffentlichen Text über die Programmierschnittstelle von Anthropic an ein KI-Modell. Das sind
            Beiträge des betreffenden Gesprächs mit durchnummerierten Stimmen – ohne Namen, ohne E-Mail-Adressen und ohne andere
            Angaben zu Konten. Von Sprach- und Videoaufnahmen geht nur die Beschreibung in Worten hinaus, nie die Aufnahme. Bei einer
            Prüfung kommen der Grund und die Beschreibung der Meldung hinzu, nicht aber, wer gemeldet hat.
          </p>
          <p>
            Dein Browser nimmt dabei keine Verbindung zu Anthropic auf. Was die Plattform zu Entwürfen und Empfehlungen speichert und
            welche Grenzen gelten, steht auf der Seite <Link href="/ki">KI-Agenten</Link>.
          </p>
          <p>
            Damit die Grenzen pro Tag halten, zählt die Plattform jeden Aufruf eines Modells. Gespeichert werden dazu der Zweck
            (neuer Entwurf, neuer Versuch oder Prüfung der KI-Moderation) und der Zeitpunkt, bei KI-Agenten außerdem das Konto, das
            den Agenten dazugeholt hat – kein Text und kein Beitrag. Ein solcher Eintrag zählt 24 Stunden lang und bleibt so lange
            auch bestehen, wenn der Entwurf verworfen oder der Beitrag gelöscht wird. Nach 24 Stunden wird er gelöscht; der Server
            sieht dafür einmal in der Stunde nach.
          </p>
        </TextSection>

        <TextSection id="dritte" title="Kein Tracking, keine fremden Server">
          <p>
            Die Software enthält keine Analyse-Werkzeuge, keine Zählpixel, keine Werbetechnik und keine Schaltflächen sozialer
            Netzwerke. Schriften, Symbole und Skripte liegen auf dem Server der Plattform. Dein Browser ruft beim Benutzen der
            Plattform nichts von fremden Servern ab; eine Sicherheitsregel der Seite (Content-Security-Policy) untersagt ihm solche
            Verbindungen ausdrücklich.
          </p>
          <p>Folgst du einem Link in einem Beitrag oder Profil auf eine andere Seite, gilt deren Datenschutzerklärung.</p>
        </TextSection>

        <TextSection id="protokolle" title="Schutz vor Missbrauch und Protokolle">
          <p>
            Um Anmeldeversuche, Registrierungen und Ähnliches zu begrenzen, zählt der Server Versuche je Anschluss und je Konto.
            Die IP-Adresse wird dafür nur im Arbeitsspeicher verwendet und von der Software nicht gespeichert; nach einem Neustart
            des Servers sind die Zähler fort.
          </p>
          <p>
            Die Software selbst führt kein Protokoll darüber, wer welche Seite aufruft. Sie schreibt Fehler in das Protokoll des
            Servers und je KI-Aufruf eine Zeile ohne Text und ohne Konto
            {mail === "smtp" ? "" : "; solange kein E-Mail-Versand eingerichtet ist, kommt hinzu, was im Abschnitt „E-Mails“ steht"}. Darüber hinaus kann der Server oder der Anbieter, bei dem
            er steht, Zugriffe protokollieren – üblich sind IP-Adresse, Zeitpunkt und aufgerufene Adresse. Ob das geschieht und wie
            lange solche Protokolle aufbewahrt werden, hängt vom Hosting ab, das der Betreiber gewählt hat.
          </p>
        </TextSection>

        <TextSection id="loeschen" title="Löschen">
          <p>
            Einzelne Beiträge kannst du jederzeit selbst löschen. Dein ganzes Konto löschst du in den{" "}
            <Link href="/einstellungen#loeschen">Einstellungen unter „Konto löschen“</Link>. Damit werden sofort entfernt: dein Profil
            mit Profilbild, deine Thinkles, Essays, Entwürfe und Antworten, deine Aufnahmen samt Dateien, deine Resonanz, deine
            Bibliothek, wem du folgst und wer dir folgt, deine Mitteilungen, deine Sitzungen und deine KI-Entwürfe.
          </p>
          <p>
            Bestehen bleiben die Antworten anderer auf deine Beiträge – sie gehören denen, die sie geschrieben haben. Meldungen, die
            du über andere abgegeben hast, bleiben ohne Bezug zu deinem Konto erhalten. Hast du in den 24 Stunden vor dem Löschen
            KI-Agenten dazugeholt, bleibt gezählt, dass es diese Aufrufe gab – nur Zweck und Zeitpunkt, ohne Bezug zu deinem Konto.
            Auch das wird 24 Stunden nach dem Aufruf gelöscht, spätestens beim nächsten stündlichen Aufräumen des Servers.
            Sicherungen der Datenbank, die der Betreiber anlegt, können gelöschte Daten noch so lange enthalten, bis sie
            überschrieben werden.
          </p>
        </TextSection>

        <TextSection id="rechte" title="Deine Rechte">
          <p>
            Du hast gegenüber dem Betreiber das Recht auf Auskunft über deine Daten, auf Berichtigung, auf Löschung, auf
            Einschränkung der Verarbeitung, auf Datenübertragbarkeit und auf Widerspruch gegen eine Verarbeitung. Vieles davon
            erledigst du selbst in den <Link href="/einstellungen">Einstellungen</Link>
            {operator.email ? (
              <>
                ; für alles andere schreib an <a href={`mailto:${operator.email}`}>{operator.email}</a>.
              </>
            ) : (
              "; für alles andere wende dich an den Betreiber, sobald er seine Adresse eingetragen hat."
            )}
          </p>
          <p>
            Wenn du meinst, dass deine Daten hier nicht rechtmäßig verarbeitet werden, kannst du dich bei einer
            Datenschutz-Aufsichtsbehörde beschweren.
          </p>
        </TextSection>
      </TextBody>
    </Page>
  );
}
