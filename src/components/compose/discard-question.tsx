"use client";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { site } from "@/config/site";

type DiscardQuestionProps = {
  /** Was verloren ginge. `null`: die Rückfrage ist zu. */
  about: "text" | "recording" | null;
  /** "close": das Blatt geht zu · "leave": die Seite /neu wird verlassen */
  way?: "close" | "leave";
  onDiscard: () => void;
  /** Escape, „Schließen“ der Rückfrage und „Zurück zur Aufnahme“: alles bleibt, wie es ist */
  onStay: () => void;
  /** bei Text: schließen und Geschriebenes merken („Später weiterschreiben“) */
  onLater?: () => void;
};

/**
 * Die Rückfrage „Verwerfen?“ – dieselbe, ob das Blatt geschlossen wird (X, Escape, Zurück-Taste)
 * oder die Seite /neu über einen Link verlassen. Text lässt sich für später merken, eine Aufnahme
 * nicht: sie wird beim Verwerfen vom Server genommen.
 */
export function DiscardQuestion({ about, way = "close", onDiscard, onStay, onLater }: DiscardQuestionProps) {
  return (
    <Dialog
      open={about !== null}
      onClose={onStay}
      title="Verwerfen?"
      footer={
        <>
          <Button variant="danger" onClick={onDiscard}>
            Verwerfen
          </Button>
          {about === "recording" ? (
            <Button variant="secondary" onClick={onStay}>
              Zurück zur Aufnahme
            </Button>
          ) : (
            <Button variant="primary" onClick={onLater ?? onStay}>
              Später weiterschreiben
            </Button>
          )}
        </>
      }
    >
      <p className="sheet__text">
        {about === "recording"
          ? `Deine Aufnahme ist noch nicht geteilt. Sie lässt sich nicht aufbewahren: Wenn du ${way === "leave" ? "die Seite jetzt verlässt" : "jetzt schließt"}, wird sie gelöscht.`
          : `Dein Text ist noch nicht geteilt. Du kannst ihn verwerfen oder später weiterschreiben – er bleibt hier, solange du ${site.name} geöffnet lässt.`}
      </p>
    </Dialog>
  );
}
