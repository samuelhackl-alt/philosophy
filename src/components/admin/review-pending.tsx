"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Steht da, solange die KI-Moderation einen Beitrag prüft, und lädt die Seite alle paar
 * Sekunden neu vom Server, bis die Empfehlung da ist (dann wird diese Komponente nicht mehr
 * gerendert und das Nachfragen endet von selbst). Im Hintergrund-Tab wird nicht gefragt.
 */
export function ReviewPending() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [router]);

  return (
    <p className="modki__pending" role="status">
      <span className="modki__dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      Die KI-Moderation prüft den Beitrag. Die Empfehlung erscheint hier von selbst.
    </p>
  );
}
