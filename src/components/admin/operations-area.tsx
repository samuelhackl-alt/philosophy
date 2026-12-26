import { removeDemoAction, seedDemoAction } from "@/app/admin/actions";
import type { OperationsView } from "@/app/admin/operations";
import { Badge } from "@/components/ui/badge";
import { formatNumber, plural } from "@/lib/format";

import { DemoPanel } from "./demo-panel";

function State({ on, children }: { on: boolean; children: string }) {
  return <Badge variant={on ? "live" : "neutral"}>{children}</Badge>;
}

/** Bereich „Betrieb“: KI, E-Mail-Versand und Beispielinhalte. */
export function OperationsArea({ operations }: { operations: OperationsView }) {
  const { ai, mail, demo } = operations;
  const demoPresent = demo.people + demo.thinkles + demo.agentPosts + demo.essays > 0;
  return (
    <div className="modops">
      <section className="modarea" aria-labelledby="mod-ki">
        <header className="modarea__head">
          <h2 className="modarea__title" id="mod-ki">
            KI
          </h2>
          <State on={ai.enabled}>{ai.enabled ? "Eingerichtet" : "Nicht eingerichtet"}</State>
        </header>
        {ai.enabled ? (
          <>
            <p className="modarea__lead">
              {ai.isMock
                ? "Es läuft der Beispiel-Anbieter: Er antwortet mit festen Texten und kostet nichts. Für echte Antworten braucht der Server einen Schlüssel (ANTHROPIC_API_KEY)."
                : "KI-Agenten und KI-Moderation stehen zur Verfügung. Nichts davon erscheint oder verschwindet ohne die Freigabe eines Menschen."}
            </p>
            <dl className="modfacts">
              <div>
                <dt>Anbieter</dt>
                <dd>{ai.isMock ? "Beispiel-Anbieter (ohne Schlüssel)" : ai.provider === "anthropic" ? "Anthropic" : ai.provider}</dd>
              </div>
              <div>
                <dt>Modell</dt>
                <dd className="modfacts__mono">{ai.model}</dd>
              </div>
              <div>
                <dt>Prüfungen der KI-Moderation</dt>
                <dd className="num">
                  {formatNumber(ai.reviews)} von {formatNumber(ai.reviewLimit)} in den letzten 24 Stunden
                </dd>
              </div>
              <div>
                <dt>Entwürfe von KI-Agenten</dt>
                <dd className="num">{formatNumber(ai.agentDrafts)} in den letzten 24 Stunden</dd>
              </div>
              <div>
                <dt>Verbrauch</dt>
                <dd className="num">
                  {formatNumber(ai.inputTokens)} Token gelesen · {formatNumber(ai.outputTokens)} Token geschrieben
                </dd>
              </div>
            </dl>
          </>
        ) : (
          <p className="modarea__lead">Ohne Schlüssel (ANTHROPIC_API_KEY in der Umgebung des Servers) blendet die Oberfläche alles aus, was mit KI-Agenten und KI-Moderation zu tun hat. Meldungen entscheidest du dann ohne Empfehlung.</p>
        )}
      </section>

      <section className="modarea" aria-labelledby="mod-mail">
        <header className="modarea__head">
          <h2 className="modarea__title" id="mod-mail">
            E-Mail-Versand
          </h2>
          <State on={mail.configured}>{mail.configured ? "Eingerichtet" : "Nicht eingerichtet"}</State>
        </header>
        {mail.configured ? (
          <dl className="modfacts">
            <div>
              <dt>Absender</dt>
              <dd>{mail.from ?? "nicht festgelegt (MAIL_FROM)"}</dd>
            </div>
          </dl>
        ) : (
          <p className="modarea__lead">
            {mail.logsAll
              ? "Bestätigungen und Links zum Zurücksetzen des Passworts werden nicht verschickt, sondern nur ins Server-Protokoll geschrieben."
              : "Bestätigungen und Links zum Zurücksetzen des Passworts werden nicht verschickt. Nur Nachrichten an Adressen aus ADMIN_EMAILS stehen im Server-Protokoll, damit sich die Moderation einrichten lässt."}{" "}
            Für den Versand braucht der Server SMTP_URL und MAIL_FROM.
          </p>
        )}
      </section>

      <section className="modarea" aria-labelledby="mod-demo">
        <header className="modarea__head">
          <h2 className="modarea__title" id="mod-demo">
            Beispielinhalte
          </h2>
          <State on={demoPresent}>{demoPresent ? "Vorhanden" : "Nicht vorhanden"}</State>
        </header>
        <p className="modarea__lead">Erfundene Köpfe mit Thinkles, Gesprächen und Essays, damit die Plattform am Anfang nicht leer ist. Alles davon ist gekennzeichnet und lässt sich restlos entfernen.</p>
        <dl className="modfacts">
          <div>
            <dt>Beispielprofile</dt>
            <dd className="num">{formatNumber(demo.people)}</dd>
          </div>
          <div>
            <dt>Thinkles und Antworten</dt>
            <dd className="num">{formatNumber(demo.thinkles)}</dd>
          </div>
          <div>
            <dt>KI-Beiträge</dt>
            <dd className="num">{plural(demo.agentPosts, "freigegebener", "freigegebene")}</dd>
          </div>
          <div>
            <dt>Essays</dt>
            <dd className="num">{formatNumber(demo.essays)}</dd>
          </div>
        </dl>
        <DemoPanel present={demoPresent} seed={seedDemoAction} remove={removeDemoAction} />
      </section>
    </div>
  );
}
