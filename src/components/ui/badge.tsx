import type { ReactNode } from "react";

import { cx } from "./cx";

export type BadgeVariant = "neutral" | "accent" | "danger" | "live" | "ki" | "count";

/**
 * Kleine Kennzeichnung. neutral: „Beispielprofil“, „Entwurf“ · accent: „Neu“ · danger: „Gesperrt“ ·
 * live: mit grünem Punkt · ki: eckig und in Mono, nur für den KI-Agenten · count: Zähler.
 */
export function Badge({ variant = "neutral", children, className, title }: { variant?: BadgeVariant; children: ReactNode; className?: string; title?: string }) {
  return (
    <span className={cx("badge", variant !== "neutral" && `badge--${variant}`, variant === "count" && "num", className)} title={title}>
      {children}
    </span>
  );
}

/** Das Zeichen des KI-Agenten. Steht überall, wo ein Beitrag von der Maschine stammt. */
export function KiBadge({ className }: { className?: string }) {
  return (
    <Badge variant="ki" className={className}>
      KI
    </Badge>
  );
}

/** Kennzeichnet ein erfundenes Profil aus den Beispielinhalten. */
export function DemoBadge({ className }: { className?: string }) {
  return (
    <Badge className={className} title="Dieses Profil gehört zu den Beispielinhalten und ist erfunden.">
      Beispielprofil
    </Badge>
  );
}
