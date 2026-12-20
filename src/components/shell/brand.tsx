import Link from "next/link";

import { Icon } from "@/components/ui/icon";
import { site } from "@/config/site";

/** Der Leitsatz mit geschütztem Leerzeichen nach „21.“, damit die Zahl nie allein am Zeilenende steht. */
export const claim = site.claim.replace(/(\d\.) /g, "$1\u00a0");

/** Zeichen und Name der Plattform; führt immer in den Denkraum. */
export function Brand() {
  return (
    <Link className="brand" href="/" aria-label={`${site.name} – zum Denkraum`}>
      <Icon name="mark" className="brand__mark" />
      <span className="brand__name">{site.name}</span>
    </Link>
  );
}
