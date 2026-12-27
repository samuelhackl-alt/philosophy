"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";

import { cx } from "./cx";
import { Icon, type IconName } from "./icon";

type MenuProps = {
  /** Was das Menü ist („Konto“, „Mehr zu dieser Thinkle“) – wird am Auslöser vorgelesen */
  label: string;
  /** Inhalt des Auslösers: ein Icon, ein Profilbild, Text */
  trigger: ReactNode;
  /**
   * Der Auslöser zeigt selbst Text (einen Namen, eine Beschriftung): dann ist dieser Text sein Name und
   * `label` wird nicht darübergelegt – sonst hieße er anders, als er aussieht (Sprachsteuerung).
   */
  triggerHasText?: boolean;
  /** Klasse für die Hülle des Auslösers, z. B. "iconbtn" */
  triggerClassName?: string;
  /** end = rechtsbündig unter dem Auslöser (Standard) · start = linksbündig */
  align?: "start" | "end";
  /** down = nach unten (Standard) · up = nach oben */
  side?: "down" | "up";
  children: ReactNode;
  className?: string;
};

/**
 * Menü, das an seinem Auslöser aufklappt. Gebaut auf <details>: es öffnet auch, bevor das
 * Skript geladen ist. Mit Skript schließt es bei Escape (Fokus zurück zum Auslöser), beim
 * Tipp daneben, wenn der Fokus es verlässt, nach der Wahl eines Links und nach einem
 * Seitenwechsel. Inhalt: <MenuLink>, <MenuButton>, <MenuSeparator>, <MenuLabel> – oder
 * eigene Elemente (ein Formular mit Server Action, ein Umschalter).
 */
export function Menu({ label, trigger, triggerHasText = false, triggerClassName, align = "end", side = "down", children, className }: MenuProps) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  // Nach einem Seitenwechsel ist das Menü zu. Nicht schon beim Start der Skripte: Wer das Menü
  // gleich nach dem Laden antippt, hat es offen, bevor die Seite „lebt“ – es soll dann offen bleiben.
  const shownPath = useRef(pathname);
  useEffect(() => {
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    ref.current?.removeAttribute("open");
  }, [pathname]);

  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    const onPointerDown = (event: PointerEvent) => {
      if (details.open && event.target instanceof Node && !details.contains(event.target)) details.open = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !details.open) return;
      details.open = false;
      details.querySelector("summary")?.focus();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (details.open && event.relatedTarget instanceof Node && !details.contains(event.relatedTarget)) details.open = false;
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    details.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      details.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  // Ein gewählter Link (oder ein Element mit data-menu-close) schließt das Menü.
  function onClick(event: React.MouseEvent<HTMLDivElement>) {
    if (event.target instanceof Element && event.target.closest("a, [data-menu-close]")) ref.current?.removeAttribute("open");
  }

  return (
    // suppressHydrationWarning: `open` setzt der Browser, wenn jemand das Menü vor dem Start der Skripte antippt.
    <details ref={ref} className={cx("menu", align === "start" && "menu--start", side === "up" && "menu--up", className)} suppressHydrationWarning>
      <summary aria-label={triggerHasText ? undefined : label}>
        {/* eigene Hülle: Safari ordnet Inhalte direkt in <summary> nicht verlässlich an */}
        <span className={triggerClassName}>{trigger}</span>
      </summary>
      <div className="menu__pop" onClick={onClick}>
        {children}
      </div>
    </details>
  );
}

/** Ein Eintrag, der irgendwohin führt. `current` markiert die Seite, auf der man gerade ist. */
export function MenuLink({ href, icon, children, current }: { href: string; icon?: IconName; children: ReactNode; current?: boolean }) {
  return (
    <Link className="menu__item" href={href} aria-current={current ? "page" : undefined}>
      {icon ? <Icon name={icon} /> : null}
      {children}
    </Link>
  );
}

type MenuButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> & {
  icon?: IconName;
  /** rot: Unwiderrufliches wie „Löschen“ */
  danger?: boolean;
  /** Menü nach dem Klick offen lassen */
  keepOpen?: boolean;
};

/** Ein Eintrag, der etwas tut. In einem <form action={…}> mit type="submit" verwenden. */
export function MenuButton({ icon, danger, keepOpen, children, type = "button", ...rest }: MenuButtonProps) {
  return (
    <button type={type} className={cx("menu__item", danger && "menu__item--danger")} data-menu-close={keepOpen ? undefined : ""} {...rest}>
      {icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu__sep" role="separator" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <p className="menu__label">{children}</p>;
}
