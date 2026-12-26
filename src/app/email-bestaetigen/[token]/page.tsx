import type { Metadata } from "next";

import { type VerifyAccountHint, VerifyEmailForm } from "@/components/account/password-forms";
import { Page } from "@/components/shell/page";
import { peekAuthToken } from "@/server/auth/tokens";
import { getViewer } from "@/server/auth/viewer";

export const metadata: Metadata = {
  title: "E-Mail-Adresse bestätigen",
  description: "Bestätige die E-Mail-Adresse deines Kontos.",
  alternates: { canonical: "/einstellungen" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Props = { params: Promise<{ token: string }> };

export default async function VerifyEmailPage({ params }: Props) {
  const { token } = await params;
  const viewer = await getViewer();
  // Bestätigen kann nur das Konto, zu dem der Link gehört (siehe `verifyEmail`). Wer nicht oder mit
  // einem anderen Konto angemeldet ist, erfährt gleich, was zu tun ist; der Link bleibt gültig.
  // Ein ungültiger Link zeigt den Knopf wie bisher – die Antwort darauf sagt, wie es weitergeht.
  const pending = token.length >= 20 && token.length <= 200 ? peekAuthToken(token, "verify_email") : null;
  const hint: VerifyAccountHint | undefined = !pending || viewer?.id === pending.userId ? undefined : viewer ? "switch" : "login";
  return (
    <Page title="E-Mail-Adresse bestätigen" lead={hint ? undefined : "Ein Klick genügt: damit bestätigst du, dass diese Adresse zu dir gehört."} width="form">
      <VerifyEmailForm token={token} signedIn={viewer !== null} hint={hint} />
    </Page>
  );
}
