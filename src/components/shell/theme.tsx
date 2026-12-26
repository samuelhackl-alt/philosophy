"use client";

import { unstable_rethrow } from "next/navigation";
import { createContext, useCallback, useContext, useState, useTransition, type ReactNode } from "react";

import { setThemeAction, setThemeChoice } from "@/app/_actions/theme";
import { cx, vars } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { useToast } from "@/components/ui/toast";
import { THEME_CHOICES, THEME_COLORS, themeChoiceLabels, type ThemeChoice } from "@/lib/theme";
import { useSubmitAction } from "@/lib/use-form-action";

type ThemeContextValue = {
  /** die gespeicherte Wahl: "system", "light" oder "dark" */
  choice: ThemeChoice;
  /** sofort umschalten und (wenn `remember`) auf dem Server merken */
  choose: (next: ThemeChoice, remember?: boolean) => void;
};

const ThemeContext = createContext<ThemeContextValue>({ choice: "system", choose: () => {} });

/** Die gewählte Darstellung und die Funktion zum Umschalten. */
export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

/** Schaltet die Seite sofort um – ohne Neuladen: nur ein Attribut am <html>-Element. */
function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", choice);
  // Farbe der Browser-Leiste mitziehen; der Server liefert sie beim nächsten Rendern ohnehin passend.
  const dark = choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute("content", dark ? THEME_COLORS.dark : THEME_COLORS.light);
  }
}

/** Stellt `useTheme()` bereit. `initial` ist die Wahl aus dem Cookie, vom Server gelesen. */
export function ThemeProvider({ initial, children }: { initial: ThemeChoice; children: ReactNode }) {
  const [choice, setChoice] = useState<ThemeChoice>(initial);
  const [, startTransition] = useTransition();
  const choose = useCallback((next: ThemeChoice, remember = true) => {
    applyTheme(next);
    setChoice(next);
    if (remember) {
      startTransition(async () => {
        try {
          await setThemeChoice(next);
        } catch (error) {
          unstable_rethrow(error);
          // Ohne Netz bleibt die Seite umgeschaltet; nur gemerkt ist die Wahl dann nicht – kein Grund
          // für die Fehlerseite. Beim nächsten Umschalten wird sie wieder gespeichert.
        }
      });
    }
  }, []);
  return <ThemeContext.Provider value={{ choice, choose }}>{children}</ThemeContext.Provider>;
}

/**
 * Schneller Wechsel zwischen hell und dunkel (Mond / Sonne). Welches Icon und welcher Text
 * gilt, entscheidet das CSS anhand der aktiven Darstellung – so stimmt es auch, wenn die
 * Seite dem System folgt und der Server die Darstellung nicht kennt.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { choose } = useTheme();
  function toggle() {
    const set = document.documentElement.getAttribute("data-theme");
    const dark = set ? set === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    choose(dark ? "light" : "dark");
  }
  return (
    <button type="button" className={cx("iconbtn", className)} onClick={toggle}>
      <Icon name="mond" className="only-light" />
      <Icon name="sonne" className="only-dark" />
      <span className="visually-hidden only-light">Zu dunkler Darstellung wechseln</span>
      <span className="visually-hidden only-dark">Zu heller Darstellung wechseln</span>
    </button>
  );
}

/**
 * Die Wahl der Darstellung als Umschalter: System · Hell · Dunkel. Ein echtes Formular –
 * funktioniert auch ohne Skript (dann mit Neuladen); mit Skript wechselt die Seite sofort. Lässt
 * sich die Wahl gerade nicht merken (kein Netz), sagt es eine kurze Meldung.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  const { choice, choose } = useTheme();
  const toast = useToast();
  const { form } = useSubmitAction(setThemeAction, (message) => toast(message, { tone: "error" }));
  return (
    <form {...form} className={className}>
      <div className="seg seg--wide" role="group" aria-label="Darstellung" style={vars({ "--n": THEME_CHOICES.length, "--i": THEME_CHOICES.indexOf(choice) })}>
        {THEME_CHOICES.map((option) => (
          <button
            key={option}
            type="submit"
            name="theme"
            value={option}
            className="seg__opt"
            aria-pressed={choice === option}
            // Sofort umschalten; gemerkt wird über das Absenden des Formulars.
            onClick={() => choose(option, false)}
          >
            {themeChoiceLabels[option]}
          </button>
        ))}
      </div>
    </form>
  );
}
