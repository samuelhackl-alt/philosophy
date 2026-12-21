import type { Metadata } from "next";

import { EssayRow } from "@/components/editor/essay-row";
import { StartEssayForm } from "@/components/editor/start-essay-form";
import { Page } from "@/components/shell/page";
import { EmptyState } from "@/components/ui/empty-state";
import { formatNumber, plural } from "@/lib/format";
import { requireViewer } from "@/server/auth/viewer";
import { listOwnEssays } from "@/server/essays";

export const metadata: Metadata = {
  title: "Entwürfe",
  description: "Deine Essays an einem Ort: Entwürfe, an denen du schreibst, und veröffentlichte Essays mit ihren Arbeitsfassungen.",
  alternates: { canonical: "/entwuerfe" },
  robots: { index: false },
};

/** Alle eigenen Essays: Entwürfe, Veröffentlichtes und Ausgeblendetes – zuletzt Bearbeitetes zuerst. */
export default async function DraftsPage() {
  const viewer = await requireViewer("/entwuerfe");
  const essays = listOwnEssays(viewer.id);
  const count = (status: "draft" | "published" | "hidden") => essays.filter((item) => item.status === status).length;
  const parts = [
    count("draft") > 0 ? plural(count("draft"), "Entwurf", "Entwürfe") : null,
    count("published") > 0 ? `${formatNumber(count("published"))} veröffentlicht` : null,
    count("hidden") > 0 ? `${formatNumber(count("hidden"))} ausgeblendet` : null,
  ].filter((part) => part !== null);

  return (
    <Page
      title="Entwürfe"
      lead={
        essays.length > 0 ? `${parts.join(", ")} – zuletzt Bearbeitetes zuerst.` : "Hier liegen deine Essays, solange du an ihnen schreibst – und danach."
      }
      tools={essays.length > 0 ? <StartEssayForm size="s" /> : undefined}
      width="text"
      className="page--drafts"
    >
      {essays.length > 0 ? (
        <ul className="drafts">
          {essays.map((item) => (
            <EssayRow key={item.id} item={item} />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon="entwuerfe"
          title="Noch kein Entwurf"
          text="Ein Essay beginnt mit einem ersten Satz. Was du schreibst, wird von selbst gespeichert und bleibt hier liegen, bis du es veröffentlichst."
        >
          <StartEssayForm />
        </EmptyState>
      )}
    </Page>
  );
}
