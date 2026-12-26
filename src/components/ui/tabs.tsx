import Link from "next/link";

import { formatNumber } from "@/lib/format";

import { cx, vars } from "./cx";
import { TabsRow } from "./tabs-row";

export type TabItem = {
  /** Adresse der Ansicht, z. B. "/?ansicht=neu" */
  href: string;
  label: string;
  /** optionale Zahl hinter der Beschriftung */
  count?: number;
};

type TabsProps = {
  /** Wofür die Reiter stehen („Ansicht des Denkraums“) – wird vorgelesen */
  label: string;
  items: TabItem[];
  /** `href` des gewählten Reiters (aus den searchParams der Seite) */
  current: string;
  /** line = unterstrichene Reiter (Standard) · seg = Umschalter mit Daumen, für 2–3 kurze Wörter */
  variant?: "line" | "seg";
  /** Beim Wechsel nach oben rollen? Standard: nein, die Seite bleibt, wo sie ist. */
  scroll?: boolean;
  className?: string;
};

/**
 * Reiter als echte Links: vom Server gerendert, ohne Skript bedienbar, mit Adresse zum Teilen.
 * Der gewählte Reiter trägt aria-current="page". Ist die Reihe breiter als der Bildschirm, rollt
 * sie seitlich und rückt den gewählten Reiter ins Bild (<TabsRow>).
 */
export function Tabs({ label, items, current, variant = "line", scroll = false, className }: TabsProps) {
  if (variant === "seg") {
    const index = Math.max(
      0,
      items.findIndex((item) => item.href === current),
    );
    return (
      <nav className={cx("seg", className)} aria-label={label} style={vars({ "--n": items.length, "--i": index })}>
        {items.map((item) => (
          <Link key={item.href} href={item.href} scroll={scroll} className="seg__opt" aria-current={item.href === current ? "page" : undefined}>
            {item.label}
          </Link>
        ))}
      </nav>
    );
  }
  return (
    <TabsRow className={cx("tabs", className)} label={label} current={current}>
      {items.map((item) => (
        <Link key={item.href} href={item.href} scroll={scroll} className="tabs__tab" aria-current={item.href === current ? "page" : undefined}>
          {item.label}
          {item.count !== undefined ? <span className="tabs__count num">{formatNumber(item.count)}</span> : null}
        </Link>
      ))}
    </TabsRow>
  );
}
