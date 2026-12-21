import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from "react";

import { cx } from "./cx";
import { Icon, type IconName } from "./icon";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
export type ButtonSize = "s" | "m" | "l";

type ButtonLook = {
  /**
   * primary = das, was man als Nächstes tut (höchstens einer pro Ansicht) · secondary = Umriss
   * (Standard) · quiet = nur Text · danger = Unwiderrufliches, erst im Bestätigungsdialog
   */
  variant?: ButtonVariant;
  /** s = 34 px (Tippfläche bleibt 44 px) · m = 44 px (Standard) · l = 52 px */
  size?: ButtonSize;
  /** füllt die verfügbare Breite */
  wide?: boolean;
  /** Icon vor der Beschriftung */
  icon?: IconName;
  /** Icon hinter der Beschriftung */
  iconEnd?: IconName;
};

/** Die Klassen eines Knopfes – für Elemente, die wie ein Knopf aussehen sollen (z. B. <summary>). */
export function buttonClass({ variant = "secondary", size = "m", wide = false }: ButtonLook = {}, className?: string): string {
  return cx("btn", `btn--${variant}`, size !== "m" && `btn--${size}`, wide && "btn--wide", className);
}

function Content({ icon, iconEnd, children }: { icon?: IconName; iconEnd?: IconName; children: ReactNode }) {
  return (
    <>
      {icon ? <Icon name={icon} /> : null}
      {children}
      {iconEnd ? <Icon name={iconEnd} /> : null}
    </>
  );
}

type ButtonProps = ButtonLook &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-busy"> & {
    /**
     * Die Aktion läuft: der Knopf zeigt einen Ring und nimmt keine Klicks an, behält aber den
     * Fokus. In Formularen übernimmt das <SubmitButton> von selbst.
     */
    busy?: boolean;
    /** Zugriff auf das Element, z. B. damit ein Dialog diesen Knopf beim Öffnen fokussiert (`initialFocus`) */
    ref?: Ref<HTMLButtonElement>;
  };

/** Ein Knopf, der etwas tut. `type` ist "button", solange nichts anderes angegeben ist. */
export function Button({ variant, size, wide, icon, iconEnd, busy = false, className, children, type = "button", ref, ...rest }: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClass({ variant, size, wide }, className)}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      {...rest}
    >
      <Content icon={icon} iconEnd={iconEnd}>
        {children}
      </Content>
    </button>
  );
}

type LinkButtonProps = ButtonLook &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
    href: string;
    /** Vorabladen der Zielseite; Standard wie bei next/link */
    prefetch?: boolean;
    /** Nach dem Wechsel nach oben rollen? Standard wie bei next/link: ja */
    scroll?: boolean;
  };

/** Ein Link, der wie ein Knopf aussieht: führt irgendwohin, statt etwas zu tun. */
export function LinkButton({ variant, size, wide, icon, iconEnd, className, children, href, prefetch, scroll, ...rest }: LinkButtonProps) {
  return (
    <Link href={href} prefetch={prefetch} scroll={scroll} className={buttonClass({ variant, size, wide }, className)} {...rest}>
      <Content icon={icon} iconEnd={iconEnd}>
        {children}
      </Content>
    </Link>
  );
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> & {
  icon: IconName;
  /** Pflicht: sagt, was der Knopf tut („In die Bibliothek“) */
  label: string;
  /** Für Umschalter: true/false setzt aria-pressed (gedrückt = Akzentfarbe, gefülltes Icon) */
  pressed?: boolean;
  /** Zugriff auf das Element, z. B. um den Fokus dorthin zurückzugeben */
  ref?: Ref<HTMLButtonElement>;
};

/** Runder Knopf, der nur ein Icon zeigt. 44 × 44 px Tippfläche. */
export function IconButton({ icon, label, pressed, className, type = "button", ref, ...rest }: IconButtonProps) {
  return (
    <button ref={ref} type={type} className={cx("iconbtn", className)} aria-label={label} aria-pressed={pressed} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

type IconLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "aria-label" | "children" | "href"> & {
  icon: IconName;
  label: string;
  href: string;
};

/** Wie <IconButton>, aber als Link. */
export function IconLink({ icon, label, href, className, ...rest }: IconLinkProps) {
  return (
    <Link href={href} className={cx("iconbtn", className)} aria-label={label} {...rest}>
      <Icon name={icon} />
    </Link>
  );
}
