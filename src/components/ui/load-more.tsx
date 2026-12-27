import type { ReactNode } from "react";

import { LinkButton } from "./button";

/**
 * „Mehr laden“ unter einer Liste, als Link auf die nächste Seite derselben Ansicht
 * (z. B. `?vor=<cursor>`): funktioniert ohne Skript und lässt sich teilen. Wer im Browser
 * nachlädt, setzt stattdessen einen <Button> in ein <div className="loadmore">.
 *
 * Zeigt die nächste Seite alles bis dorthin (Mitteilungen, Köpfe), bleibt die Stelle stehen. Zeigt
 * sie nur den nächsten Abschnitt (Cursor, z. B. „Folgende“), bekommt der Link einen Anker auf den
 * Anfang der Liste und `scroll`: sonst stünde man nach dem Wechsel an ihrem Ende.
 */
export function LoadMore({ href, scroll = false, children = "Mehr laden" }: { href: string; scroll?: boolean; children?: ReactNode }) {
  return (
    <div className="loadmore">
      <LinkButton href={href} variant="secondary" scroll={scroll}>
        {children}
      </LinkButton>
    </div>
  );
}
