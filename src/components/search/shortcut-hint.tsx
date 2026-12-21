"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** Apple-Geräte benutzen ⌘, alle anderen Strg. */
function readPlatform(): "mac" | "other" {
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent) ? "mac" : "other";
}

/** Welche Taste die Schnellsuche öffnet; `null` auf dem Server und ohne Skript. */
export function useShortcutPlatform(): "mac" | "other" | null {
  return useSyncExternalStore<"mac" | "other" | null>(subscribe, readPlatform, () => null);
}

/**
 * Das Kürzel der Schnellsuche („⌘K“ oder „Strg K“) als kleines Zeichen. Erscheint erst mit
 * Skript – ohne Skript gibt es auch das Kürzel nicht. Nur Zierde: vorgelesen wird es nicht.
 */
export function ShortcutHint({ className }: { className?: string }) {
  const platform = useShortcutPlatform();
  if (!platform) return null;
  return (
    <kbd className={className} aria-hidden="true">
      {platform === "mac" ? "⌘K" : "Strg K"}
    </kbd>
  );
}
