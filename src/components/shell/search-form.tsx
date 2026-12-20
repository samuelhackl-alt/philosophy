import { Icon } from "@/components/ui/icon";

/**
 * Suchfeld als Pille. Ein gewöhnliches GET-Formular auf /suche – funktioniert ohne Skript.
 * Passt in `tools` von <Page> oder oben auf die Suchseite.
 */
export function SearchForm({ defaultValue, placeholder = "Gedanken, Köpfe, Themen", autoFocus }: { defaultValue?: string; placeholder?: string; autoFocus?: boolean }) {
  return (
    <form className="search" action="/suche" method="get" role="search">
      <label>
        <span className="visually-hidden">Suche</span>
        <Icon name="suche" />
        <input type="search" name="q" defaultValue={defaultValue} placeholder={placeholder} autoComplete="off" enterKeyHint="search" autoFocus={autoFocus} />
      </label>
    </form>
  );
}
