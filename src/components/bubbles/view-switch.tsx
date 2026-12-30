"use client";

import { unstable_rethrow } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState, useTransition, type MouseEvent, type ReactNode } from "react";

import { setDenkraumView } from "@/app/_actions/view";
import { cx, vars } from "@/components/ui/cx";

import { type DenkraumView } from "./view";

type ViewContextValue = { view: DenkraumView; choose: (next: DenkraumView) => void };

const ViewContext = createContext<ViewContextValue>({ view: "blasen", choose: () => {} });

/**
 * Hält die gewählte Ansicht (Blasen oder Strom) für alles darin. `initial` kommt vom Server
 * (Adresse `?ansicht=` oder Cookie), damit die Seite schon richtig ankommt; danach schaltet
 * der Browser sofort um. Gemerkt wird die Wahl im Hintergrund vom Server (`setDenkraumView`):
 * Er setzt das Cookie, weil Safari eines, das ein Skript schreibt, nach sieben Tagen verwirft.
 */
export function DenkraumViewProvider({ initial, children }: { initial: DenkraumView; children: ReactNode }) {
  // `saving`: wie viele eigene Speicheraufrufe noch unterwegs sind.
  const [state, setState] = useState<{ view: DenkraumView; from: DenkraumView; saving: number }>({ view: initial, from: initial, saving: 0 });
  const [, startTransition] = useTransition();
  // Kommt vom Server eine andere Vorgabe (z. B. über einen Link mit ?ansicht=), gilt sie – außer
  // sie ist nur das Echo eines eigenen Speicherns: Mit der Antwort schickt der Server die Seite neu,
  // und wer inzwischen wieder umgeschaltet hat, soll nicht kurz die ältere Wahl sehen.
  if (state.from !== initial) setState(state.saving > 0 ? { ...state, from: initial } : { view: initial, from: initial, saving: 0 });

  const choose = useCallback((next: DenkraumView) => {
    setState((current) => ({ ...current, view: next, saving: current.saving + 1 }));
    startTransition(async () => {
      try {
        await setDenkraumView(next);
      } catch (error) {
        unstable_rethrow(error);
        // Ohne Netz bleibt die Seite umgeschaltet; nur gemerkt ist die Wahl dann nicht – kein Grund
        // für eine Meldung. Beim nächsten Umschalten wird sie wieder gespeichert.
      } finally {
        setState((current) => ({ ...current, saving: Math.max(0, current.saving - 1) }));
      }
    });
  }, []);
  const value = useMemo(() => ({ view: state.view, choose }), [state.view, choose]);
  return <ViewContext.Provider value={value}>{children}</ViewContext.Provider>;
}

export function useDenkraumView(): ViewContextValue {
  return useContext(ViewContext);
}

const OPTIONS: Array<{ view: DenkraumView; label: string }> = [
  { view: "blasen", label: "Blasen" },
  { view: "strom", label: "Strom" },
];

type ViewSwitchProps = {
  /** Adressen der beiden Ansichten – so funktioniert der Umschalter auch ohne Skript */
  hrefs: Record<DenkraumView, string>;
  className?: string;
};

/**
 * „Blasen | Strom“: dieselben Beiträge als Blasenfeld oder nur als Strom. Zwei Links mit
 * Adresse; im Browser schalten sie sofort um, tragen die Wahl in die Adresse ein und lassen
 * sie den Server in einem Cookie merken. Ohne Skript führen die Links zur Adresse der Ansicht;
 * gemerkt wird sie dann nicht.
 */
export function ViewSwitch({ hrefs, className }: ViewSwitchProps) {
  const { view, choose } = useDenkraumView();

  function onClick(event: MouseEvent<HTMLAnchorElement>, next: DenkraumView) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if (next === view) return;
    // Erst die Adresse, dann das Speichern: Die Antwort des Servers gilt so schon der neuen Adresse.
    window.history.replaceState(null, "", hrefs[next]);
    choose(next);
    if (next === "strom") window.scrollTo(0, 0);
  }

  return (
    <nav className={cx("seg", className)} aria-label="Ansicht" style={vars({ "--n": OPTIONS.length, "--i": view === "strom" ? 1 : 0 })}>
      {OPTIONS.map((option) => (
        <a key={option.view} className="seg__opt" href={hrefs[option.view]} aria-current={option.view === view ? "true" : undefined} onClick={(event) => onClick(event, option.view)}>
          {option.label}
        </a>
      ))}
    </nav>
  );
}

/**
 * Ein Hinweis neben dem Umschalter, der nur zur Ansicht „Blasen“ gehört („Je mehr Resonanz, desto größer
 * die Blase.“): Im Strom gibt es keine Blasen, dort steht er nicht.
 */
export function BubbleViewNote({ className, children }: { className?: string; children: ReactNode }) {
  const { view } = useDenkraumView();
  return view === "blasen" ? <p className={className}>{children}</p> : null;
}

/**
 * Der Bereich des Blasenfelds. In der Ansicht „Strom“ ist er auf iPhone und iPad
 * ausgeblendet (das Feld hält dann von selbst an); am Mac steht er immer neben dem Strom.
 */
export function FieldSpace({ titleId, children }: { titleId?: string; children: ReactNode }) {
  const { view } = useDenkraumView();
  return (
    <section className={cx("space", view === "strom" && "space--off")} aria-labelledby={titleId}>
      {children}
    </section>
  );
}
