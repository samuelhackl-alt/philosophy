import type { Metadata } from "next";

import { ResetPasswordForm } from "@/components/account/password-forms";
import { Page } from "@/components/shell/page";
import { LinkButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";

export const metadata: Metadata = {
  title: "Neues Passwort festlegen",
  description: "Lege ein neues Passwort für dein Konto fest.",
  // Der Link ist geheim: eine Adresse ohne ihn als Hauptadresse, nichts davon in Suchmaschinen.
  alternates: { canonical: "/passwort-vergessen" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Props = { params: Promise<{ token: string }> };

export default async function ResetPasswordPage({ params }: Props) {
  const { token } = await params;
  // Die Form eines echten Links (siehe resetPasswordSchema); ob er noch gilt, zeigt sich beim Speichern.
  const plausible = token.length >= 20 && token.length <= 200;
  return (
    <Page title="Neues Passwort festlegen" lead={plausible ? "Wähle ein neues Passwort für dein Konto." : undefined} width="form">
      {plausible ? (
        <ResetPasswordForm token={token} />
      ) : (
        <div className="form">
          <Notice tone="error">Dieser Link ist unvollständig oder ungültig. Fordere bitte einen neuen an.</Notice>
          <div className="form__actions">
            <LinkButton href="/passwort-vergessen" variant="primary">
              Neuen Link anfordern
            </LinkButton>
          </div>
        </div>
      )}
    </Page>
  );
}
