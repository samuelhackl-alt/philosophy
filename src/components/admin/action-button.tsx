"use client";

import { useState } from "react";

import type { AdminResult } from "@/app/admin/actions";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import type { IconName } from "@/components/ui/icon";
import { useToast } from "@/components/ui/toast";
import { actionFailureMessage } from "@/lib/submit-failure";

type ActionButtonProps = {
  label: string;
  /** Zusatz nur für Screenreader */
  context?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  /** Die Server Action, an ihr Ziel gebunden */
  action: () => Promise<AdminResult>;
};

/** Ein Schritt ohne Rückfrage (er ändert nichts für andere): ruft die Action und meldet das Ergebnis. */
export function ActionButton({ label, context, variant = "secondary", size = "s", icon, action }: ActionButtonProps) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function run() {
    if (busy) return;
    setBusy(true);
    let result: AdminResult;
    try {
      result = await action();
    } catch (error) {
      result = { ok: false, error: actionFailureMessage(error) };
    }
    setBusy(false);
    if (result.ok) toast(result.message, { tone: "success" });
    else toast(result.error, { tone: "error" });
  }

  return (
    <Button variant={variant} size={size} icon={icon} busy={busy} onClick={run}>
      {label}
      {context ? <span className="visually-hidden"> {context}</span> : null}
    </Button>
  );
}
