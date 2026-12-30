"use client";

import { usePathname, useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { startEssayAction } from "@/app/_actions/essays";
import { deletePostAction } from "@/app/_actions/posts";
import { ReportDialog } from "@/components/report/report-button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { Menu, MenuButton } from "@/components/ui/menu";
import { Notice } from "@/components/ui/notice";
import { useToast } from "@/components/ui/toast";
import { initialFormState } from "@/lib/form-state";
import { actionFailureMessage } from "@/lib/submit-failure";
import { useFormAction } from "@/lib/use-form-action";
import type { PostView } from "@/server/posts/types";

import { forgetPost } from "./post-list-memory";
import { afterDeleteHref, canExpandToEssay, deletedMessage, postNoun } from "./post-menu-rules";

type PostMenuProps = {
  post: PostView;
  /** true für Gäste: „Melden“ öffnet die Einladung zum Konto */
  guest?: boolean;
  className?: string;
};

/**
 * Das Menü „Mehr“ eines Beitrags: Link kopieren, Melden – und für eigene Beiträge Löschen
 * sowie (bei einer eigenen Thinkle, die keine Antwort ist) „Zum Essay ausbauen“. Steht in
 * jeder Karte und im Kopf der Einzelansicht.
 */
export function PostMenu({ post, guest = false, className }: PostMenuProps) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const askLogin = useLoginPrompt();
  const [reportOpen, setReportOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, startDelete] = useTransition();
  const { state: essayState, pending: essayPending, form: essayForm } = useFormAction(startEssayAction, initialFormState);

  const noun = postNoun(post);
  const own = post.viewer.isAuthor;

  // Der Auslöser eines Dialogs ist ein Eintrag des (dann geschlossenen) Menüs. Nach dem
  // Schließen geht der Fokus deshalb zurück zum Knopf „Mehr“.
  const anchorRef = useRef<HTMLSpanElement>(null);
  function refocusMenu() {
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && active instanceof HTMLElement && active.offsetParent !== null) return;
      anchorRef.current?.previousElementSibling?.querySelector("summary")?.focus();
    });
  }
  function closeDelete() {
    setDeleteOpen(false);
    refocusMenu();
  }
  function closeReport() {
    setReportOpen(false);
    refocusMenu();
  }

  async function copyLink() {
    const url = new URL(post.href, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(url);
      toast("Der Link liegt in deiner Zwischenablage.", { tone: "success" });
    } catch {
      toast("Der Link ließ sich nicht kopieren. Du findest ihn in der Adresszeile des Beitrags.", { tone: "error", action: { label: "Zum Beitrag", href: post.href } });
    }
  }

  function report() {
    if (guest) askLogin("Um etwas zu melden, brauchst du ein Konto.");
    else setReportOpen(true);
  }

  function confirmDelete() {
    if (deleting) return;
    setDeleteError(null);
    startDelete(async () => {
      try {
        const result = await deletePostAction(post.id);
        if (!result.ok) {
          if (result.needsLogin) {
            setDeleteOpen(false);
            askLogin("Deine Sitzung ist abgelaufen. Melde dich an, um den Beitrag zu löschen.");
          } else setDeleteError(result.error);
          return;
        }
        setDeleteOpen(false);
        toast(deletedMessage(post), { tone: "success" });
        // Auf der Seite des Beitrags selbst geht es weiter zum Gespräch davor oder in den Denkraum;
        // in einer Liste verschwindet der Beitrag an Ort und Stelle.
        // Listen, die Nachgeladenes behalten oder sich für „Zurück“ etwas merken, zeigen ihn nicht wieder.
        forgetPost(post.id);
        const next = afterDeleteHref(post, pathname);
        if (next) router.replace(next);
        else router.refresh();
      } catch (error) {
        setDeleteError(actionFailureMessage(error));
      }
    });
  }

  // Scheitert „Zum Essay ausbauen“, sagt eine Meldung, warum (bei Erfolg leitet die Action weiter).
  const [seenEssayState, setSeenEssayState] = useState(essayState);
  if (seenEssayState !== essayState) {
    setSeenEssayState(essayState);
    if (!essayState.ok && essayState.message) toast(essayState.message, { tone: "error" });
  }

  return (
    <>
      <Menu label={`Mehr zu ${noun.dative}`} trigger={<Icon name="mehr" />} triggerClassName="iconbtn" className={className}>
        <MenuButton icon="link" onClick={() => void copyLink()}>
          Link kopieren
        </MenuButton>
        {own && canExpandToEssay(post) ? (
          <form {...essayForm}>
            <input type="hidden" name="originId" value={post.id} />
            <MenuButton type="submit" icon="essay" keepOpen aria-busy={essayPending || undefined} aria-disabled={essayPending || undefined} onClick={(event) => (essayPending ? event.preventDefault() : undefined)}>
              Zum Essay ausbauen
            </MenuButton>
          </form>
        ) : null}
        {own ? (
          <MenuButton
            icon="loeschen"
            danger
            onClick={() => {
              setDeleteError(null);
              setDeleteOpen(true);
            }}
          >
            Löschen
          </MenuButton>
        ) : (
          <MenuButton icon="melden" onClick={report}>
            Melden
          </MenuButton>
        )}
      </Menu>
      <span ref={anchorRef} hidden />

      {own ? (
        <Dialog
          open={deleteOpen}
          onClose={() => (deleting ? undefined : closeDelete())}
          title={`${noun.capital} löschen?`}
          footer={
            <>
              <Button variant="quiet" onClick={closeDelete} disabled={deleting}>
                Abbrechen
              </Button>
              <Button variant="danger" busy={deleting} onClick={confirmDelete}>
                Löschen
              </Button>
            </>
          }
        >
          <p className="sheet__text">
            {noun.capital} verschwindet für alle und lässt sich nicht wiederherstellen.
            {post.replyCount > 0 ? " Antworten darauf bleiben stehen, mit dem Hinweis, dass der ursprüngliche Beitrag entfernt wurde." : ""}
          </p>
          {deleteError ? <Notice tone="error">{deleteError}</Notice> : null}
        </Dialog>
      ) : (
        <ReportDialog open={reportOpen} onClose={closeReport} targetType="post" targetId={post.id} subject={`${noun.label} von ${post.author.displayName}`} />
      )}
    </>
  );
}
