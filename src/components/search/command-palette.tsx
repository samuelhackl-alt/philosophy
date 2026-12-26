"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type KeyboardEvent, type MouseEvent, type ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";

import { Avatar } from "@/components/ui/avatar";
import { DemoBadge, KiBadge } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { Sheet } from "@/components/ui/dialog";
import { Icon, type IconName } from "@/components/ui/icon";
import { TopicDot } from "@/components/ui/topic";
import { discardBody } from "@/lib/fetch";

import { type PaletteOption, type PaletteSuggestion, buildOptions, cleanQuery, isPaletteShortcut, moveActive, parseSuggestions, queryState, resultAnnouncement, searchHref } from "./logic";
import { useShortcutPlatform } from "./shortcut-hint";

type OpenPalette = (initialQuery?: string) => void;

const PaletteContext = createContext<OpenPalette>(() => {});

/**
 * Öffnet die Schnellsuche aus einem eigenen Bedienelement:
 *
 *   const openSearch = useCommandPalette();
 *   <button onClick={() => openSearch()}>Suchen</button>
 */
export function useCommandPalette(): OpenPalette {
  return useContext(PaletteContext);
}

/** Pause nach dem letzten Tastendruck, bevor gefragt wird. */
const DEBOUNCE_MS = 140;
/** Ab dieser Breite führt das Suchfeld im Seitenkopf in die Schnellsuche (Mac). */
const DESKTOP_QUERY = "(min-width: 1180px)";

const UNREACHABLE = "Die Suche ist gerade nicht erreichbar. Prüf deine Verbindung und versuch es noch einmal.";
const TOO_MANY = "Zu viele Suchanfragen in kurzer Zeit. Warte einen Moment und versuch es dann noch einmal.";

type Loaded = { query: string; items: PaletteSuggestion[]; error: string | null };

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

const POST_ICONS: Record<string, IconName> = { essay: "essay", audio: "mic", video: "video", text: "text" };

/** Das Zeichen links in einer Zeile. */
function OptionSign({ option }: { option: PaletteOption }) {
  if (option.type === "place") return <Icon name={option.icon} />;
  if (option.type === "all") return <Icon name="suche" />;
  const { suggestion } = option;
  if (suggestion.type === "topic") return <TopicDot hue={suggestion.hue} />;
  if (suggestion.type === "person") return <Avatar name={suggestion.label} userId={suggestion.id} avatarVersion={suggestion.avatarVersion} size={28} />;
  if (suggestion.ki) return <Icon name="agent" />;
  return <Icon name={POST_ICONS[suggestion.kind] ?? "text"} />;
}

/**
 * Die zweite Zeile: wer dahintersteht. Ein KI-Beitrag trägt hier das Zeichen „KI“, ein erfundenes
 * Profil aus den Beispielinhalten „Beispielprofil“ – wie überall sonst, wo sie genannt werden.
 */
function OptionDetail({ option }: { option: PaletteOption }) {
  const suggestion = option.type === "suggestion" ? option.suggestion : null;
  const ki = suggestion?.type === "post" && suggestion.ki;
  const demo = suggestion !== null && suggestion.type !== "topic" && suggestion.isDemo;
  if (!option.detail && !ki && !demo) return null;
  return (
    <span className="palette__sub">
      {ki ? <KiBadge /> : null}
      {option.detail ? <span className="palette__detail">{option.detail}</span> : null}
      {demo ? <DemoBadge className="palette__demo" /> : null}
    </span>
  );
}

/**
 * Die Schnellsuche: ⌘K / Strg+K überall, „/“ außerhalb von Feldern. Ein Dialog mit einem
 * Suchfeld; darunter Themen, Köpfe und Beiträge als eine Liste, bedienbar mit den Pfeiltasten
 * (Combobox: der Fokus bleibt im Feld, `aria-activedescendant` zeigt auf die gewählte Zeile).
 * Steht einmal in <AppProviders>; ohne Skript bleibt die Suche das gewöhnliche Formular.
 */
export function CommandPaletteProvider({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState<Loaded>({ query: "", items: [], error: null });
  const [active, setActive] = useState(0);
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const router = useRouter();
  const pathname = usePathname();
  const platform = useShortcutPlatform();
  const baseId = useId();
  const listId = `${baseId}-liste`;

  const clean = cleanQuery(query);
  const state = queryState(clean);
  // Vorschläge gehören zu genau der Eingabe, für die sie kamen – ältere Antworten gelten nicht.
  const current = state === "ok" && loaded.query === clean ? loaded : null;
  const waiting = state === "ok" && !current;
  const options = useMemo(() => buildOptions(clean, current?.items ?? [], signedIn), [clean, current, signedIn]);
  const activeIndex = options.length === 0 ? -1 : Math.min(Math.max(active, 0), options.length - 1);
  const activeOption = activeIndex >= 0 ? options[activeIndex] : undefined;

  const show = useCallback<OpenPalette>((initialQuery) => {
    setQuery(initialQuery ?? "");
    setActive(0);
    setOpenedOn(window.location.pathname);
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    request.current += 1; // laufende Antworten verwerfen
    setOpen(false);
  }, []);

  // Hat die Seite gewechselt (ein Treffer wurde gewählt), schließt sich die Schnellsuche.
  if (open && openedOn !== null && openedOn !== pathname) {
    setOpenedOn(null);
    setOpen(false);
  }

  // Kürzel: ⌘K / Strg+K öffnet und schließt; „/“ öffnet, wenn gerade nicht geschrieben wird.
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      if (!isPaletteShortcut(event, isTyping(event.target))) return;
      if (open) {
        if (event.key === "/") return; // im Suchfeld ist „/“ ein Zeichen
        event.preventDefault();
        close();
        return;
      }
      // Liegt schon ein Fenster über der Seite (Composer, Rückfrage), bleibt es dabei.
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      show();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, show, close]);

  // Am Mac führt ein Klick in das Suchfeld des Seitenkopfs (data-palette) in die Schnellsuche.
  useEffect(() => {
    function onMouseDown(event: globalThis.MouseEvent) {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const input = event.target.closest("form.search[data-palette] input");
      if (!(input instanceof HTMLInputElement) || !window.matchMedia(DESKTOP_QUERY).matches) return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      show(input.value);
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [show]);

  // Vorschläge holen: kurz warten, dann fragen; eine neuere Eingabe verwirft die ältere Antwort.
  useEffect(() => {
    if (!open || state !== "ok" || loaded.query === clean) return;
    const ticket = ++request.current;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      let next: Loaded;
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(clean)}`, { signal: controller.signal, credentials: "same-origin", cache: "no-store", headers: { accept: "application/json" } });
        if (response.status === 429) {
          discardBody(response);
          next = { query: clean, items: [], error: TOO_MANY };
        } else {
          if (!response.ok) discardBody(response);
          const parsed = response.ok ? parseSuggestions(await response.json()) : null;
          next = parsed ? { query: clean, items: parsed.items, error: null } : { query: clean, items: [], error: UNREACHABLE };
        }
      } catch {
        if (controller.signal.aborted) return;
        next = { query: clean, items: [], error: UNREACHABLE };
      }
      if (ticket !== request.current) return;
      setLoaded(next);
      setActive(0);
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, state, clean, loaded.query]);

  // Die gewählte Zeile bleibt im sichtbaren Teil der Liste.
  useEffect(() => {
    if (!open || !activeOption) return;
    listRef.current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [open, activeOption]);

  function go(href: string) {
    close();
    router.push(href);
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(moveActive(activeIndex, options.length, event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      // Noch keine Vorschläge da? Dann führt Enter zu allen Ergebnissen.
      if (activeOption) go(activeOption.href);
      else if (state === "ok") go(searchHref(clean));
    }
  }

  /** Ein gewöhnlicher Klick schließt und wechselt; mit ⌘ oder Strg öffnet der Browser einen neuen Tab. */
  function onOptionClick(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    go(href);
  }

  const optionId = (index: number) => `${baseId}-o${index}`;
  const message =
    current?.error ??
    (state === "short"
      ? "Gib mindestens zwei Buchstaben oder Ziffern ein."
      : current && current.items.length === 0
        ? `Keine Vorschläge für „${clean}“. Die Suche schaut gründlicher nach.`
        : null);
  const announcement = waiting ? "" : (current?.error ?? (state === "short" ? "Gib mindestens zwei Buchstaben oder Ziffern ein." : state === "ok" ? resultAnnouncement(clean, current?.items.length ?? 0) : ""));

  return (
    <PaletteContext.Provider value={show}>
      {children}
      <Sheet
        open={open}
        onClose={close}
        title="Schnellsuche"
        titleHidden
        bare
        size="l"
        className="palette"
        initialFocus={inputRef}
        headCenter={
          <div className="palette__field">
            <Icon name="suche" />
            <input
              ref={inputRef}
              className="palette__input"
              type="text"
              inputMode="search"
              enterKeyHint="search"
              role="combobox"
              aria-label="Suche nach Gedanken, Köpfen und Themen"
              aria-expanded={options.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
              aria-busy={waiting || undefined}
              placeholder="Gedanken, Köpfe, Themen"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={100}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={onInputKeyDown}
            />
          </div>
        }
      >
        <div className="palette__body" ref={listRef}>
          {message ? <p className={cx("palette__msg", current?.error && "palette__msg--error")}>{message}</p> : null}
          <div className="palette__list" id={listId} role="listbox" aria-label={state === "empty" ? "Gehe zu" : "Vorschläge"}>
            {options.map((option, index) => (
              <Link
                key={option.key}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex}
                tabIndex={-1}
                prefetch={false}
                href={option.href}
                className={cx("palette__opt", option.type === "all" && "palette__opt--all")}
                onClick={(event) => onOptionClick(event, option.href)}
                onMouseMove={() => (index === activeIndex ? undefined : setActive(index))}
              >
                <span className="palette__sign" aria-hidden="true">
                  <OptionSign option={option} />
                </span>
                <span className="palette__label">
                  <span className="palette__name">{option.label}</span>
                  <OptionDetail option={option} />
                </span>
                <span className="palette__tag">{option.tag}</span>
              </Link>
            ))}
          </div>
        </div>
        <footer className="palette__foot" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> wählen
          </span>
          <span>
            <kbd>Enter</kbd> öffnen
          </span>
          <span>
            <kbd>Esc</kbd> schließen
          </span>
          {platform ? (
            <span className="palette__foot-key">
              <kbd>{platform === "mac" ? "⌘K" : "Strg K"}</kbd>
            </span>
          ) : null}
        </footer>
        <p className="visually-hidden" role="status">
          {announcement}
        </p>
      </Sheet>
    </PaletteContext.Provider>
  );
}
