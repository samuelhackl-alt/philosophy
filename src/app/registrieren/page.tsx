import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { firstParam } from "@/components/account/logic";
import { RegisterForm } from "@/components/account/register-form";
import { Page } from "@/components/shell/page";
import { site } from "@/config/site";
import { getViewer } from "@/server/auth/viewer";
import { safeNextPath } from "@/server/request";

export const metadata: Metadata = {
  title: "Konto erstellen",
  description: `Erstelle ein Konto bei ${site.name}: eigene Gedanken teilen, antworten, Themen und Köpfen folgen.`,
  alternates: { canonical: "/registrieren" },
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function RegisterPage({ searchParams }: Props) {
  const next = safeNextPath(firstParam((await searchParams).weiter), "/");
  if (await getViewer()) redirect(next);
  return (
    <Page title="Konto erstellen" lead="Ein Konto genügt, um eigene Gedanken zu teilen, zu antworten und Resonanz zu geben." width="form">
      <RegisterForm next={next} />
    </Page>
  );
}
