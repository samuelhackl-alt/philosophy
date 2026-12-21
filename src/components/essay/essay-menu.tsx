"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { setEssayFeaturedAction } from "@/app/_actions/essays";
import { ReportDialog } from "@/components/report/report-button";
import { Icon } from "@/components/ui/icon";
import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { Menu, MenuButton, MenuLink, MenuSeparator } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";

type EssayMenuProps = {
  postId: string;
  /** Adresse der Leseansicht (für „Link kopieren“) */
  href: string;
  title: string;
  authorName: string;
  /** die schauende Person hat den Essay geschrieben: „Bearbeiten“ statt „Melden“ */
  isAuthor: boolean;
  /** Moderation: darf den „Essay der Woche“ wählen */
  isAdmin: boolean;
  /** der Essay ist gerade als „Essay der Woche“ ausgewählt */
  featured: boolean;
  guest: boolean;
};

const OFFLINE = "Das hat gerade nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.";

/**
 * Das Menü „Mehr“ der Leseansicht: Link kopieren, für die Verfasserin oder den Verfasser
 * „Bearbeiten“ (dort lässt sich der Essay auch zurückziehen oder löschen), für die Moderation
 * die Wahl zum „Essay der Woche“, für alle anderen „Melden“.
 */
export function EssayMenu({ postId, href, title, authorName, isAuthor, isAdmin, featured, guest }: EssayMenuProps) {
  const router = useRouter();
  const toast = useToast();
  const askLogin = useLoginPrompt();
  const [pending, startTransition] = useTransition();
  // Stand der Auswahl: sofort umgestellt, vom Server bestätigt.
  const [shown, setShown] = useState({ value: featured, from: featured });
  if (shown.from !== featured) setShown({ value: featured, from: featured });

  // Der Dialog „Melden“ steht neben dem Menü, nicht darin: ein geschlossenes Menü zeigt nichts an.
  const [reportOpen, setReportOpen] = useState(false);
  const holderRef = useRef<HTMLSpanElement>(null);

  function report() {
    if (guest) askLogin("Um etwas zu melden, brauchst du ein Konto.");
    else setReportOpen(true);
  }

  /** Nach dem Schließen des Dialogs geht der Fokus zurück zum Knopf „Mehr“. */
  function closeReport() {
    setReportOpen(false);
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && active instanceof HTMLElement && active.offsetParent !== null) return;
      holderRef.current?.querySelector("summary")?.focus();
    });
  }

  async function copyLink() {
    const url = new URL(href, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(url);
      toast("Der Link liegt in deiner Zwischenablage.", { tone: "success" });
    } catch {
      toast("Der Link ließ sich nicht kopieren. Du findest ihn in der Adresszeile.", { tone: "error" });
    }
  }

  function toggleFeatured() {
    if (pending) return;
    const next = !shown.value;
    setShown((current) => ({ ...current, value: next }));
    startTransition(async () => {
      try {
        const result = await setEssayFeaturedAction(postId, next);
        if (!result.ok) {
          setShown((current) => ({ ...current, value: !next }));
          if (result.needsLogin) askLogin("Deine Sitzung ist abgelaufen. Melde dich an und versuch es noch einmal.");
          else toast(result.error, { tone: "error" });
          return;
        }
        setShown((current) => ({ ...current, value: result.featured }));
        toast(result.featured ? "Dieser Essay ist jetzt der Essay der Woche." : "Dieser Essay ist nicht mehr der Essay der Woche.", { tone: "success" });
        router.refresh();
      } catch {
        setShown((current) => ({ ...current, value: !next }));
        toast(OFFLINE, { tone: "error" });
      }
    });
  }

  return (
    <span className="essaymenu" ref={holderRef}>
      <Menu label="Mehr zu diesem Essay" trigger={<Icon name="mehr" />} triggerClassName="iconbtn">
        <MenuButton icon="link" onClick={() => void copyLink()}>
          Link kopieren
        </MenuButton>
        {isAuthor ? (
          <MenuLink href={`/schreiben/${postId}`} icon="bearbeiten">
            Bearbeiten
          </MenuLink>
        ) : null}
        {isAdmin ? (
          <>
            <MenuSeparator />
            <MenuButton icon="stern" aria-disabled={pending || undefined} onClick={toggleFeatured}>
              {shown.value ? "Nicht mehr zeigen" : "Als Essay der Woche zeigen"}
            </MenuButton>
          </>
        ) : null}
        {isAuthor ? null : (
          <>
            {isAdmin ? <MenuSeparator /> : null}
            <MenuButton icon="melden" onClick={report}>
              Melden
            </MenuButton>
          </>
        )}
      </Menu>
      {isAuthor ? null : <ReportDialog open={reportOpen} onClose={closeReport} targetType="post" targetId={postId} subject={`Essay „${title}“ von ${authorName}`} />}
    </span>
  );
}
