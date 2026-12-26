import type { Metadata } from "next";

import { ResendVerification } from "@/components/account/resend-verification";
import { TopicBubblePicker } from "@/components/bubbles/topic-bubble-picker";
import { Page } from "@/components/shell/page";
import { LinkButton } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { site } from "@/config/site";
import { requireViewer } from "@/server/auth/viewer";
import { MAIL_LOGGED_FOR_MODERATION, MAIL_NOT_SET_UP, mailCanBeSent, mailIsLoggedForModeration } from "@/server/mail";
import { listTopics } from "@/server/topics";

import { saveTopicFollowsAction } from "../_actions/settings";

export const metadata: Metadata = {
  title: "Willkommen",
  description: `Wähle die Themen, die dich beschäftigen. Daraus entsteht dein Strom bei ${site.name}.`,
  alternates: { canonical: "/willkommen" },
  robots: { index: false },
};

export default async function WelcomePage() {
  const viewer = await requireViewer("/willkommen");
  const topics = listTopics(viewer.id);
  const followed = topics.filter((topic) => topic.viewerFollows).map((topic) => topic.id);
  const firstName = viewer.displayName.split(/\s+/)[0] ?? viewer.displayName;

  return (
    <Page
      title={`Willkommen, ${firstName}`}
      lead="Schön, dass du da bist. Welche Themen beschäftigen dich? Aus deiner Auswahl entsteht „Für dich“ im Denkraum – ändern kannst du sie jederzeit."
      width="text"
      className="page--welcome"
    >
      <form action={saveTopicFollowsAction} className="welcome">
        <input type="hidden" name="weiter" value="/" />
        <h2 className="visually-hidden">Themen wählen</h2>
        <TopicBubblePicker topics={topics} defaultValue={followed} label="Themen, denen du folgst" className="welcome__pick" />
        <div className="welcome__actions">
          <SubmitButton size="l">Auswahl speichern</SubmitButton>
          <LinkButton href="/" variant="quiet">
            Später
          </LinkButton>
        </div>
      </form>
      {viewer.emailVerified ? null : (
        <section className="welcome__mail" aria-labelledby="welcome-mail">
          <h2 className="sectionlabel" id="welcome-mail">
            Noch etwas
          </h2>
          {mailCanBeSent() ? (
            <>
              <p className="form__note">Wir haben dir eine E-Mail mit einem Bestätigungslink geschickt. Damit stellst du sicher, dass du dein Passwort zurücksetzen kannst.</p>
              <ResendVerification />
            </>
          ) : (
            // Im Betrieb ohne Mailversand: nichts behaupten, was nicht stimmt.
            <p className="form__note">
              {MAIL_NOT_SET_UP} Deine E-Mail-Adresse kannst du bestätigen, sobald er läuft – den Link forderst du dann in den Einstellungen an.
              {mailIsLoggedForModeration() ? ` ${MAIL_LOGGED_FOR_MODERATION}` : null}
            </p>
          )}
        </section>
      )}
    </Page>
  );
}
