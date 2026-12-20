"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { IconButton } from "./button";
import { Icon } from "./icon";

export type ToastTone = "info" | "success" | "error";
export type ToastOptions = {
  /** success zeigt einen Haken, error ein Warnzeichen (und wird sofort vorgelesen) */
  tone?: ToastTone;
  /** ein Link in der Meldung, z. B. { label: "Ansehen", href: "/t/abc" } */
  action?: { label: string; href: string };
};

type ToastItem = { id: number; text: string; tone: ToastTone; action?: { label: string; href: string } };
type ShowToast = (text: string, options?: ToastOptions) => void;

const ToastContext = createContext<ShowToast>(() => {});

/**
 * Kurze Meldung am unteren Rand zeigen: `const toast = useToast(); toast("In der Bibliothek.")`.
 * Sie verschwindet nach ein paar Sekunden von selbst (Fehler bleiben länger) und wird von
 * Screenreadern vorgelesen. Für Meldungen zu einem Formular ist <FormMessage> gedacht.
 */
export function useToast(): ShowToast {
  return useContext(ToastContext);
}

const VISIBLE_MS: Record<ToastTone, number> = { info: 5000, success: 5000, error: 9000 };
const MAX_VISIBLE = 3;

/** Stellt `useToast()` bereit und rendert die Meldungen. Steht einmal im Root-Layout. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const show = useCallback<ShowToast>(
    (text, options) => {
      const id = nextId.current++;
      const tone = options?.tone ?? "info";
      setItems((current) => [...current, { id, text, tone, action: options?.action }].slice(-MAX_VISIBLE));
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), VISIBLE_MS[tone]),
      );
    },
    [dismiss],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const region = useMemo(
    () => (
      // Der Bereich steht immer im Dokument, damit Screenreader neue Meldungen bemerken.
      <div className="toasts" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className="toast" role={item.tone === "error" ? "alert" : undefined}>
            {item.tone === "success" ? <Icon name="check" /> : null}
            {item.tone === "error" ? <Icon name="warnung" /> : null}
            <span className="toast__text">{item.text}</span>
            {item.action ? (
              <Link className="toast__action" href={item.action.href} onClick={() => dismiss(item.id)}>
                {item.action.label}
              </Link>
            ) : null}
            <IconButton icon="x" label="Meldung schließen" onClick={() => dismiss(item.id)} />
          </div>
        ))}
      </div>
    ),
    [items, dismiss],
  );

  return (
    <ToastContext.Provider value={show}>
      {children}
      {region}
    </ToastContext.Provider>
  );
}
