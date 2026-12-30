"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { deletePostAction } from "@/app/_actions/posts";
import { forgetPost } from "@/components/post/post-list-memory";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { actionFailureMessage } from "@/lib/submit-failure";

type DeleteEssayButtonProps = { postId: string; title: string; published: boolean };

/** „Löschen“ in der Übersicht der Entwürfe – erst nach einer Rückfrage. */
export function DeleteEssayButton({ postId, title, published }: DeleteEssayButtonProps) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await deletePostAction(postId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setOpen(false);
      // Eine gemerkte Liste (Denkraum, Profil) zeigt den Essay nach „Zurück“ nicht wieder.
      forgetPost(postId);
      toast(published ? "Der Essay ist gelöscht." : "Der Entwurf ist gelöscht.");
      router.refresh();
    } catch (error) {
      setError(actionFailureMessage(error, "Keine Verbindung zum Server. Prüf deine Verbindung und versuch es noch einmal."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="quiet"
        size="s"
        icon="loeschen"
        className="draft__delete"
        aria-label={`„${title}“ löschen`}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        Löschen
      </Button>
      <Dialog
        open={open}
        onClose={() => (busy ? undefined : setOpen(false))}
        title={published ? "Essay löschen?" : "Entwurf löschen?"}
        footer={
          <>
            <Button variant="quiet" onClick={() => (busy ? undefined : setOpen(false))}>
              Abbrechen
            </Button>
            <Button variant="danger" busy={busy} onClick={() => void remove()}>
              Löschen
            </Button>
          </>
        }
      >
        <p className="sheet__text">
          {published
            ? `„${title}“ verschwindet für alle – samt Arbeitsfassung. Das lässt sich nicht rückgängig machen.`
            : `„${title}“ wird endgültig gelöscht. Das lässt sich nicht rückgängig machen.`}
        </p>
        {error ? (
          <p className="eddialog__error" role="alert">
            {error}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}
