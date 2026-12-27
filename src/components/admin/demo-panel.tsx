"use client";

import { useState } from "react";

import type { AdminResult } from "@/app/admin/actions";
import { Notice } from "@/components/ui/notice";

import { ConfirmButton } from "./confirm-button";

type DemoPanelProps = {
  /** Sind gerade Beispielinhalte vorhanden? */
  present: boolean;
  seed: () => Promise<AdminResult>;
  remove: () => Promise<AdminResult>;
};

/**
 * Die beiden Knöpfe zu den Beispielinhalten. Das Ergebnis bleibt als Zusammenfassung stehen
 * (und wird vorgelesen), statt nach ein paar Sekunden zu verschwinden.
 */
export function DemoPanel({ present, seed, remove }: DemoPanelProps) {
  const [result, setResult] = useState<AdminResult | null>(null);
  return (
    <div className="moddemo">
      <div className="moddemo__actions">
        <ConfirmButton
          label="Beispielinhalte einspielen"
          size="m"
          variant={present ? "secondary" : "primary"}
          title="Beispielinhalte einspielen?"
          confirmLabel="Einspielen"
          action={seed}
          onResult={setResult}
        >
          <p>Es entstehen erfundene Köpfe mit Thinkles, Gesprächen und Essays. Alle sind als „Beispielprofil“ gekennzeichnet.</p>
          <p>Was schon vorhanden ist, bleibt; es wird ergänzt, was fehlt, und überarbeitete Beispieltexte kommen auf den neuen Stand. Echte Konten und ihre Beiträge werden nicht angefasst.</p>
        </ConfirmButton>
        {present ? (
          <ConfirmButton
            label="Beispielinhalte entfernen"
            size="m"
            title="Beispielinhalte entfernen?"
            confirmLabel="Entfernen"
            danger
            action={remove}
            onResult={setResult}
          >
            <p>Alle Beispielprofile und ihre Thinkles und Essays werden gelöscht – samt Resonanz, Bibliothekseinträgen und Folgen, die daran hingen.</p>
            <p>Echte Konten und ihre Beiträge bleiben bestehen; ihre Antworten auf Beispielbeiträge zeigen danach, dass der ursprüngliche Beitrag entfernt wurde. Du kannst die Beispielinhalte später wieder einspielen.</p>
          </ConfirmButton>
        ) : null}
      </div>
      <div aria-live="polite">
        {result ? <Notice tone={result.ok ? "success" : "error"}>{result.ok ? result.message : result.error}</Notice> : null}
      </div>
    </div>
  );
}
