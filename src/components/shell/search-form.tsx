import { ShortcutHint } from "@/components/search/shortcut-hint";
import { Icon } from "@/components/ui/icon";

type SearchFormProps = {
  defaultValue?: string;
  placeholder?: string;
  autoFocus?: boolean;
  /**
   * Am Mac öffnet ein Klick in das Feld die Schnellsuche (⌘K) und das Feld zeigt das Kürzel.
   * Standard: ja. Die Suchseite selbst schaltet das ab – dort ist das Feld die Suche.
   */
  palette?: boolean;
};

/**
 * Suchfeld als Pille. Ein gewöhnliches GET-Formular auf /suche – funktioniert ohne Skript.
 * Passt in `tools` von <Page> oder oben auf die Suchseite. Mit Skript und am Mac führt es in
 * die Schnellsuche (<CommandPalette>, einmal im Rahmen der App eingehängt).
 */
export function SearchForm({ defaultValue, placeholder = "Gedanken, Köpfe, Themen", autoFocus, palette = true }: SearchFormProps) {
  return (
    <form className="search" action="/suche" method="get" role="search" data-palette={palette ? "" : undefined}>
      <label>
        <span className="visually-hidden">Suche</span>
        <Icon name="suche" />
        <input type="search" name="q" defaultValue={defaultValue} placeholder={placeholder} autoComplete="off" enterKeyHint="search" autoFocus={autoFocus} maxLength={100} />
      </label>
      {palette ? <ShortcutHint className="search__key" /> : null}
    </form>
  );
}
