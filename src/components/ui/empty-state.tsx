import type { ReactNode } from "react";

import { cx, vars } from "./cx";
import { Icon, type IconName } from "./icon";

type EmptyStateProps = {
  /** Ein Satz, der sagt, was hier (noch) fehlt – in der Serife, wie ein Gedanke */
  title: string;
  /** Was man tun kann */
  text?: ReactNode;
  /** Knöpfe oder Links für den nächsten Schritt */
  children?: ReactNode;
  /** Icon in der Blase; ohne Angabe bleibt sie leer */
  icon?: IconName;
  /** Farbton der Blase (0–359), z. B. der des Themas */
  hue?: number;
  /** Überschriftenebene, passend zur Seite. Standard: h2 */
  as?: "h1" | "h2" | "h3";
  /** linksbündig und ohne viel Luft (in schmalen Spalten) */
  align?: "center" | "start";
  className?: string;
};

/** Leerer Zustand: eine leere Blase, ein Satz, ein nächster Schritt. */
export function EmptyState({ title, text, children, icon, hue, as: Heading = "h2", align = "center", className }: EmptyStateProps) {
  return (
    <div className={cx("empty", align === "start" && "empty--start", className)}>
      <span className="empty__bubble glass" style={hue === undefined ? undefined : vars({ "--h": hue })} aria-hidden="true">
        {icon ? <Icon name={icon} /> : null}
      </span>
      <Heading className="empty__title">{title}</Heading>
      {text ? <p className="empty__text">{text}</p> : null}
      {children ? <div className="empty__actions">{children}</div> : null}
    </div>
  );
}
