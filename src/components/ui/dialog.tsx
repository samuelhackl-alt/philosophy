"use client";

import { useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

import { IconButton } from "./button";
import { cx } from "./cx";

type OverlayProps = {
  /** Sichtbar? Der Zustand gehört der aufrufenden Komponente. */
  open: boolean;
  /** Wird gerufen bei Escape, Tipp neben die Fläche und „Schließen“ – setzt `open` auf false. */
  onClose: () => void;
  /** Überschrift; ohne sie wäre das Fenster für Screenreader namenlos */
  title: string;
  /** Überschrift nur vorlesen, nicht zeigen (wenn der Kopf etwas anderes zeigt) */
  titleHidden?: boolean;
  children: ReactNode;
  /** Fußzeile mit den Knöpfen; der wichtigste steht zuletzt */
  footer?: ReactNode;
  /** Breite ab 700 px: s = 420, m = 520 (Standard), l = 600 */
  size?: "s" | "m" | "l";
  /** Element, das beim Öffnen den Fokus bekommt (sonst das erste Bedienelement) */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Inhalt auch geschlossen im Dokument behalten (z. B. damit ein Entwurf nicht verloren geht) */
  keepMounted?: boolean;
  className?: string;
};

type SheetProps = OverlayProps & {
  /** volle Höhe (Composer); sonst so hoch wie der Inhalt */
  tall?: boolean;
  /** ersetzt die Überschrift in der Mitte des Kopfes (z. B. Text | Audio | Video) */
  headCenter?: ReactNode;
  /** rechts im Kopf (z. B. das eigene Profilbild) */
  headEnd?: ReactNode;
  /** Inhalt ohne den rollenden Rahmen .sheet__body – für Inhalte mit eigenem Aufbau */
  bare?: boolean;
};

/* Mehrere offene Fenster teilen sich eine Sperre für das Rollen der Seite. */
let openOverlays = 0;
function lockScroll(): () => void {
  openOverlays += 1;
  document.documentElement.classList.add("is-locked");
  return () => {
    openOverlays = Math.max(0, openOverlays - 1);
    if (openOverlays === 0) document.documentElement.classList.remove("is-locked");
  };
}

/**
 * Gemeinsame Mechanik von <Sheet> und <Dialog>: ein natives <dialog>, modal geöffnet.
 * Der Browser hält den Fokus im Fenster und macht die Seite dahinter unbedienbar; wir
 * kümmern uns um Escape, den Tipp daneben, die Rückgabe des Fokus und das Bildschirm-Keyboard.
 */
function useModal(
  open: boolean,
  onClose: () => void,
  initialFocus?: RefObject<HTMLElement | null>,
): { ref: RefObject<HTMLDialogElement | null>; handleClose: () => void } {
  const ref = useRef<HTMLDialogElement>(null);
  // Wie oft wir das Fenster gerade selbst geschlossen haben: der Browser meldet jedes Schließen
  // nachträglich mit einem close-Ereignis, und das ist dann keine Entscheidung des Nutzers.
  // (Im Entwicklungsmodus räumt React jeden Effekt einmal probeweise ab – ohne diese Zählung
  // schlösse sich ein Fenster, das gleich offen eingehängt wird, sofort wieder.)
  const ownCloses = useRef(0);

  // Vor dem Zeichnen und vor den Effekten des Inhalts (useLayoutEffect): Ein Inhalt, der beim
  // Erscheinen selbst den Fokus setzt (das Textfeld des Composers), findet das Fenster dann schon
  // offen vor. Mit useEffect liefe der Effekt des Inhalts zuerst – in ein noch geschlossenes
  // Fenster, wo focus() nichts bewirkt –, und der Fokus bliebe auf „Schließen“ stehen.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;

    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", ""); // sehr alte Browser: wenigstens sichtbar
    }
    initialFocus?.current?.focus();
    const unlock = lockScroll();

    // Bildschirm-Keyboard (iOS): das Fenster rückt über die verdeckte Fläche.
    const viewport = window.visualViewport;
    const onViewport = () => {
      if (!viewport) return;
      const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      dialog.style.setProperty("--kb", covered > 80 ? `${Math.round(covered)}px` : "0px");
    };
    viewport?.addEventListener("resize", onViewport);
    viewport?.addEventListener("scroll", onViewport);

    return () => {
      viewport?.removeEventListener("resize", onViewport);
      viewport?.removeEventListener("scroll", onViewport);
      dialog.style.removeProperty("--kb");
      unlock();
      if (dialog.open) {
        if (typeof dialog.close === "function") {
          ownCloses.current += 1;
          dialog.close();
        } else dialog.removeAttribute("open");
      }
      // Fokus zurück an das Element, das geöffnet hat – sofern es noch da ist.
      if (opener && opener.isConnected) opener.focus();
    };
  }, [open, initialFocus]);

  // Das close-Ereignis des Browsers: nur weitergeben, wenn der Browser von sich aus geschlossen
  // hat (z. B. ein Formular mit method="dialog") und das Fenster nach unserem Zustand noch offen ist.
  const handleClose = () => {
    if (ownCloses.current > 0) {
      ownCloses.current -= 1;
      return;
    }
    if (open) onClose();
  };

  return { ref, handleClose };
}

/** Escape: der Browser will schließen – über den Zustand entscheidet die aufrufende Komponente. */
function cancelHandler(onClose: () => void) {
  return (event: React.SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    onClose();
  };
}

/**
 * Blatt: am iPhone von unten, ab 700 px ein mittiger Dialog. Für alles, was mehr ist als eine
 * Rückfrage – Thinkle erstellen, Melden, Themen wählen.
 * Kopf: Schließen links, Überschrift (oder `headCenter`) in der Mitte, `headEnd` rechts.
 */
export function Sheet({ open, onClose, title, titleHidden, children, footer, size = "m", tall, headCenter, headEnd, bare, initialFocus, keepMounted, className }: SheetProps) {
  const { ref: dialogRef, handleClose } = useModal(open, onClose, initialFocus);
  const titleId = useId();
  const mounted = open || keepMounted;
  return (
    <dialog ref={dialogRef} className="overlay" aria-labelledby={titleId} onCancel={cancelHandler(onClose)} onClose={handleClose}>
      <div className="overlay__scrim" onClick={onClose} aria-hidden="true" />
      <div className={cx("sheet", size !== "m" && `sheet--${size}`, tall && "sheet--tall", className)}>
        <div className="sheet__grab" aria-hidden="true" />
        <header className="sheet__head">
          <IconButton icon="x" label="Schließen" onClick={onClose} />
          <h2 className={cx("sheet__title", Boolean(titleHidden || headCenter) && "visually-hidden")} id={titleId}>
            {title}
          </h2>
          {headCenter}
          {headEnd}
        </header>
        {mounted ? bare ? children : <div className="sheet__body">{children}</div> : null}
        {mounted && footer ? <footer className="sheet__foot">{footer}</footer> : null}
      </div>
    </dialog>
  );
}

/**
 * Dialog: klein und mittig, auch am iPhone. Für Rückfragen und kurze Hinweise
 * („Thinkle löschen?“). Überschrift links, Schließen rechts, Knöpfe im Fuß.
 */
export function Dialog({ open, onClose, title, titleHidden, children, footer, size = "s", initialFocus, keepMounted, className }: OverlayProps) {
  const { ref: dialogRef, handleClose } = useModal(open, onClose, initialFocus);
  const titleId = useId();
  const mounted = open || keepMounted;
  return (
    <dialog ref={dialogRef} className="overlay overlay--dialog" aria-labelledby={titleId} onCancel={cancelHandler(onClose)} onClose={handleClose}>
      <div className="overlay__scrim" onClick={onClose} aria-hidden="true" />
      <div className={cx("sheet", size !== "m" && `sheet--${size}`, className)}>
        <header className="sheet__head">
          <h2 className={cx("sheet__title", titleHidden && "visually-hidden")} id={titleId}>
            {title}
          </h2>
          <IconButton icon="x" label="Schließen" onClick={onClose} />
        </header>
        {mounted ? <div className="sheet__body">{children}</div> : null}
        {mounted && footer ? <footer className="sheet__foot">{footer}</footer> : null}
      </div>
    </dialog>
  );
}
