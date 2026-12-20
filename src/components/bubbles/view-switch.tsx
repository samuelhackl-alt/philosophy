"use client";

import { createContext, useCallback, useContext, useMemo, useState, type MouseEvent, type ReactNode } from "react";

import { cx, vars } from "@/components/ui/cx";

import { type DenkraumView, VIEW_COOKIE } from "./view";

type ViewContextValue = { view: DenkraumView; choose: (next: DenkraumView) => void };

const ViewContext = createContext<ViewContextValue>({ view: "blasen", choose: () => {} });

const YEAR_SECONDS = 365 * 24 * 60 * 60;

/** Merkt sich die Ansicht ein Jahr lang – nur diese eine Einstellung, nichts über die Person. */
function rememberView(view: DenkraumView): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${VIEW_COOKIE}=${view}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax${secure}`;
}

/**
 * Hält die gewählte Ansicht (Blasen oder Strom) für alles darin. `initial` kommt vom Server
 * (Adresse `?ansicht=` oder Cookie), damit die Seite schon richtig ankommt; danach schaltet
 * der Browser ohne Umweg über den Server um.
 */
export function DenkraumViewProvider({ initial, children }: { initial: DenkraumView; children: ReactNode }) {
  const [state, setState] = useState<{ view: DenkraumView; from: DenkraumView }>({ view: initial, from: initial });
  // Kommt vom Server eine andere Vorgabe (z. B. über einen Link mit ?ansicht=), gilt sie.
  if (state.from !== initial) setState({ view: initial, from: initial });

  const choose = useCallback((next: DenkraumView) => {
    setState((current) => ({ ...current, view: next }));
    rememberView(next);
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
 * Adresse; im Browser schalten sie sofort um, behalten die Wahl in einem Cookie und tragen
 * sie in die Adresse ein.
 */
export function ViewSwitch({ hrefs, className }: ViewSwitchProps) {
  const { view, choose } = useDenkraumView();

  function onClick(event: MouseEvent<HTMLAnchorElement>, next: DenkraumView) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if (next === view) return;
    choose(next);
    window.history.replaceState(null, "", hrefs[next]);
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

/** Zeigt seine Kinder nur in einer der beiden Ansichten (auf iPhone und iPad). */
export function OnlyInView({ view: wanted, children }: { view: DenkraumView; children: ReactNode }) {
  const { view } = useDenkraumView();
  return view === wanted ? <>{children}</> : null;
}
