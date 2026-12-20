/**
 * Helle und dunkle Darstellung. Die Wahl steht im Cookie `theme` ("light" | "dark"); fehlt es,
 * folgt die Seite dem System. Der Server schreibt die Wahl als <html data-theme="…"> in die
 * Seite – so stimmt die Darstellung vom ersten Bild an, ganz ohne Skript.
 * Die Farben selbst stehen in src/styles/tokens.css.
 */
export const THEME_COOKIE = "theme";

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** Was man wählen kann: eine feste Darstellung oder „wie das System“. */
export const THEME_CHOICES = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

export const themeChoiceLabels: Record<ThemeChoice, string> = {
  system: "System",
  light: "Hell",
  dark: "Dunkel",
};

/** Farbe der Browser-Leiste (<meta name="theme-color">). Muss zu --space in tokens.css passen. */
export const THEME_COLORS: Record<Theme, string> = {
  light: "#f4f7fb",
  dark: "#0e1217",
};

/** Liest eine Wahl aus einem Cookie- oder Formularwert; alles Unbekannte heißt „System“. */
export function parseThemeChoice(value: unknown): ThemeChoice {
  return value === "light" || value === "dark" ? value : "system";
}
