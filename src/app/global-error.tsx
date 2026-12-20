"use client";

// Fällt das Root-Layout selbst aus, ersetzt diese Datei die ganze Seite – sie bringt darum
// ihr eigenes <html> und <body> mit und lädt die Stile selbst.
import "@/styles/index.css";

import { useEffect } from "react";

import { site } from "@/config/site";

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang={site.language} data-scroll-behavior="smooth">
      <body>
        <title>{`Fehler – ${site.name}`}</title>
        <main className="main lonepage">
          <div className="empty">
            <span className="empty__bubble glass" aria-hidden="true" />
            <h1 className="empty__title">{site.name} ist gerade nicht erreichbar.</h1>
            <p className="empty__text">Es liegt an uns, nicht an dir. Versuch es in einem Augenblick noch einmal.</p>
            <div className="empty__actions">
              <button type="button" className="btn btn--primary" onClick={() => retry()}>
                Noch einmal versuchen
              </button>
              {/* Bewusst ein gewöhnlicher Link: er lädt die Seite vollständig neu. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a className="btn btn--secondary" href="/">
                Zum Denkraum
              </a>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
