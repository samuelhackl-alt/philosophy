import type { ReactNode } from "react";

import { cx } from "./cx";
import { Icon, type IconName } from "./icon";

export type NoticeTone = "info" | "success" | "error";

const ICON: Record<NoticeTone, IconName> = { info: "info", success: "check", error: "warnung" };

/**
 * Ein ruhiger Hinweis im Fluss der Seite: was ist passiert, was kann man tun.
 * Fehler werden sofort vorgelesen (role="alert"), alles andere höflich (role="status").
 */
export function Notice({ tone = "info", children, className, id }: { tone?: NoticeTone; children: ReactNode; className?: string; id?: string }) {
  return (
    <div id={id} className={cx("notice", tone !== "info" && `notice--${tone}`, className)} role={tone === "error" ? "alert" : "status"}>
      <Icon name={ICON[tone]} />
      <div>{children}</div>
    </div>
  );
}

/**
 * Die Meldung zu einem ganzen Formular, direkt aus dem Zustand einer Server Action
 * (`FormState` aus src/lib/form-state.ts): `ok` → Erfolg, sonst Fehler. Ohne Meldung
 * erscheint nichts.
 */
export function FormMessage({ state, className }: { state: { ok: boolean; message?: string } | null | undefined; className?: string }) {
  if (!state?.message) return null;
  return (
    <Notice tone={state.ok ? "success" : "error"} className={className}>
      {state.message}
    </Notice>
  );
}
