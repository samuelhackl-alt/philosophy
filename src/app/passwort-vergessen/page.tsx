import type { Metadata } from "next";

import { ForgotPasswordForm } from "@/components/account/password-forms";
import { Page } from "@/components/shell/page";

export const metadata: Metadata = {
  title: "Passwort vergessen",
  description: "Lass dir einen Link schicken, mit dem du ein neues Passwort festlegst.",
  alternates: { canonical: "/passwort-vergessen" },
  robots: { index: false },
};

export default function ForgotPasswordPage() {
  return (
    <Page title="Passwort vergessen" lead="Gib die E-Mail-Adresse deines Kontos ein. Wir schicken dir einen Link, mit dem du ein neues Passwort festlegst." width="form">
      <ForgotPasswordForm />
    </Page>
  );
}
