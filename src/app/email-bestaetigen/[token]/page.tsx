import type { Metadata } from "next";

import { VerifyEmailForm } from "@/components/account/password-forms";
import { Page } from "@/components/shell/page";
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
  return (
    <Page title="E-Mail-Adresse bestätigen" lead="Ein Klick genügt: damit bestätigst du, dass diese Adresse zu dir gehört." width="form">
      <VerifyEmailForm token={token} signedIn={viewer !== null} />
    </Page>
  );
}
