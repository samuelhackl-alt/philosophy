import type { Metadata } from "next";
import Link from "next/link";

import { EssayRow } from "@/components/editor/essay-row";
import { StartEssayForm } from "@/components/editor/start-essay-form";
import { Page } from "@/components/shell/page";
import { LinkButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { limits } from "@/config/site";
import { formatNumber } from "@/lib/format";
import { requireViewer } from "@/server/auth/viewer";
import { listOwnEssays } from "@/server/essays";

export const metadata: Metadata = {
  title: "Essay schreiben",
  description: `Beginne einen Essay oder schreib an einem Entwurf weiter. Ein Essay hat mindestens ${limits.essayMinWords} Wörter und wird erst öffentlich, wenn du ihn veröffentlichst.`,
  alternates: { canonical: "/schreiben" },
  robots: { index: false },
};

const RECENT = 3;

/** Der ruhige Anfang: einen Essay beginnen oder an einem der letzten Entwürfe weiterschreiben. */
export default async function WritePage() {
  const viewer = await requireViewer("/schreiben");
  const essays = listOwnEssays(viewer.id);
  const recent = essays.slice(0, RECENT);

  return (
    <Page title="Essay schreiben" lead="Für Gedanken, die mehr Raum brauchen als eine Thinkle." width="text" className="page--write">
      <section className="writestart" aria-labelledby="write-start">
        <h2 className="visually-hidden" id="write-start">
          Neu beginnen
        </h2>
        <StartEssayForm />
        <ul className="writestart__facts">
          <li>
            <Icon name="check" size="s" />
            <span>Dein Text wird beim Schreiben von selbst gespeichert.</span>
          </li>
          <li>
            <Icon name="sichtbar" size="s" />
            <span>Öffentlich wird er erst, wenn du ihn veröffentlichst.</span>
          </li>
          <li>
            <Icon name="essay" size="s" />
            <span>
              Ein Essay hat mindestens {formatNumber(limits.essayMinWords)} Wörter und ein bis {limits.topicsPerPost} Themen.
            </span>
          </li>
        </ul>
      </section>

      {recent.length > 0 ? (
        <section className="writerecent" aria-labelledby="write-recent">
          <div className="writerecent__head">
            <h2 className="sectionlabel" id="write-recent">
              Zuletzt bearbeitet
            </h2>
            <LinkButton href="/entwuerfe" variant="quiet" size="s" iconEnd="weiter">
              {essays.length > RECENT ? `Alle ${formatNumber(essays.length)} Entwürfe und Essays` : "Entwürfe"}
            </LinkButton>
          </div>
          <ul className="drafts">
            {recent.map((item) => (
              <EssayRow key={item.id} item={item} as="h3" compact />
            ))}
          </ul>
        </section>
      ) : (
        <p className="writerecent__none">
          Was du beginnst, liegt danach unter <Link href="/entwuerfe">Entwürfe</Link>.
        </p>
      )}
    </Page>
  );
}
