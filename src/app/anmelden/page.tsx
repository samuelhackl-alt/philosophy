import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { firstParam } from "@/components/account/logic";
import { LoginForm } from "@/components/account/login-form";
import { Page } from "@/components/shell/page";
import { site } from "@/config/site";
import { getViewer } from "@/server/auth/viewer";
import { safeNextPath } from "@/server/request";

export const metadata: Metadata = {
  title: "Anmelden",
  description: `Melde dich bei ${site.name} an, um Gedanken zu teilen, zu antworten und Resonanz zu geben.`,
  alternates: { canonical: "/anmelden" },
  robots: { index: false },
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function LoginPage({ searchParams }: Props) {
  // Nur Pfade der eigenen Seite; die Action prüft das Ziel beim Absenden noch einmal.
  const next = safeNextPath(firstParam((await searchParams).weiter), "/");
  if (await getViewer()) redirect(next);
  return (
    <Page title="Anmelden" lead="Schön, dass du wieder da bist." width="form">
      <LoginForm next={next} />
    </Page>
  );
}
