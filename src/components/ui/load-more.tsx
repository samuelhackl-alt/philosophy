import type { ReactNode } from "react";

import { LinkButton } from "./button";

/**
 * „Mehr laden“ unter einer Liste, als Link auf die nächste Seite derselben Ansicht
 * (z. B. `?vor=<cursor>`): funktioniert ohne Skript und lässt sich teilen. Wer im Browser
 * nachlädt, setzt stattdessen einen <Button> in ein <div className="loadmore">.
 */
export function LoadMore({ href, children = "Mehr laden" }: { href: string; children?: ReactNode }) {
  return (
    <div className="loadmore">
      <LinkButton href={href} variant="secondary" scroll={false}>
        {children}
      </LinkButton>
    </div>
  );
}
