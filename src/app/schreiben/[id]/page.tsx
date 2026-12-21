import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { EssayEditor } from "@/components/editor/essay-editor";
import { Page } from "@/components/shell/page";
import { requireViewer } from "@/server/auth/viewer";
import { getEssayBySlug, getEssayForEdit } from "@/server/essays";
import { listTopicRefs } from "@/server/topics";

type EditorPageProps = { params: Promise<{ id: string }> };

/** Kennungen von Beiträgen sind kurz und bestehen aus Buchstaben, Ziffern, „_“ und „-“. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

/** Platz in der oberen Leiste, in den der Editor „Veröffentlichen“ und das Menü setzt. */
const TOOLS_SLOT = "essay-editor-tools";

export async function generateMetadata({ params }: EditorPageProps): Promise<Metadata> {
  const { id } = await params;
  return {
    title: "Essay schreiben",
    description: "Schreib deinen Essay in Ruhe: Der Text wird von selbst gespeichert und erst öffentlich, wenn du ihn veröffentlichst.",
    alternates: { canonical: ID_PATTERN.test(id) ? `/schreiben/${id}` : "/schreiben" },
    // Die Arbeitsfassung gehört nur der Verfasserin oder dem Verfasser.
    robots: { index: false, follow: false },
  };
}

/**
 * Der Essay-Editor. Nur für die Verfasserin oder den Verfasser: fremde und unbekannte Essays
 * sehen von außen gleich aus (nicht gefunden).
 */
export default async function EssayEditorPage({ params }: EditorPageProps) {
  const { id } = await params;
  if (!ID_PATTERN.test(id)) notFound();
  const viewer = await requireViewer(`/schreiben/${id}`);

  const state = getEssayForEdit(id, viewer.id);
  if (!state) notFound();

  // Seit wann der öffentliche Stand gilt: nach einer Überarbeitung deren Datum, sonst das der Veröffentlichung.
  const published = state.status === "published" && state.slug ? getEssayBySlug(state.slug, { id: viewer.id, isAdmin: viewer.isAdmin }) : null;
  const publicSince = state.status === "published" ? (published?.revisedAt ?? state.publishedAt) : null;

  return (
    <Page
      title="Essay schreiben"
      titleMode="hidden"
      back={{ href: "/entwuerfe", label: "Entwürfe" }}
      backTools={<div id={TOOLS_SLOT} className="edtop" />}
      chrome="bare"
      width="text"
      className="page--editor"
    >
      <EssayEditor key={state.id} initial={state} topics={listTopicRefs()} publicSince={publicSince} slotId={TOOLS_SLOT} />
    </Page>
  );
}
