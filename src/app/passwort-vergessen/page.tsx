import type { Metadata } from "next";

import { ForgotPasswordForm } from "@/components/account/password-forms";
import { Page } from "@/components/shell/page";
import { getOperator } from "@/components/text/operator";
import { LinkButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { MAIL_LOGGED_FOR_MODERATION, MAIL_NOT_SET_UP, mailCanBeSent, mailIsLoggedForModeration } from "@/server/mail";

export const metadata: Metadata = {
  title: "Passwort vergessen",
  description: "Lass dir einen Link schicken, mit dem du ein neues Passwort festlegst.",
  alternates: { canonical: "/passwort-vergessen" },
  robots: { index: false },
};

export default function ForgotPasswordPage() {
  // Im Betrieb ohne Mailversand käme nie ein Link an. Das steht hier für alle gleich – es hängt
  // nicht vom Konto ab und verrät deshalb nichts darüber, wen es gibt.
  if (!mailCanBeSent()) {
    const contact = getOperator().email;
    const notice = (
      <Notice>
        <p>{MAIL_NOT_SET_UP} Ein Link zum Zurücksetzen kann deshalb gerade nicht per E-Mail kommen.</p>
        {contact ? (
          <p>
            Wende dich an den Betreiber: <a href={`mailto:${contact}`}>{contact}</a>
          </p>
        ) : null}
      </Notice>
    );
    // Das Formular bleibt nur, solange es jemandem nützt: Für die Adressen der Moderation steht der
    // Link im Protokoll des Servers – so kommt der Betreiber in sein Konto, bevor der Versand läuft.
    if (mailIsLoggedForModeration()) {
      return (
        <Page title="Passwort vergessen" width="form">
          <div className="form">
            {notice}
            <p className="form__note">{MAIL_LOGGED_FOR_MODERATION}</p>
            <ForgotPasswordForm />
          </div>
        </Page>
      );
    }
    return (
      <Page title="Passwort vergessen" width="form">
        <div className="form">
          {notice}
          <div className="form__actions">
            <LinkButton href="/anmelden">Zur Anmeldung</LinkButton>
          </div>
        </div>
      </Page>
    );
  }
  return (
    <Page title="Passwort vergessen" lead="Gib die E-Mail-Adresse deines Kontos ein. Wir schicken dir einen Link, mit dem du ein neues Passwort festlegst." width="form">
      <ForgotPasswordForm />
    </Page>
  );
}
