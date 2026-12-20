import type { ReactNode } from "react";

import { cx } from "./cx";

/**
 * Der Icon-Satz GLAS: 24er-Raster, eine Strichstärke (1,6), runde Enden und Ecken.
 * Farbe und Strich erbt jedes Icon über die Klasse .ico vom umgebenden Text.
 * Gefüllt sind nur die Zeichen für Abspielen, Stopp, Pause und einzelne Punkte.
 *
 * Die Formen stehen einmal pro Seite im <IconSprite /> (Root-Layout); <Icon name="…" />
 * verweist nur darauf. Neue Icons hier ergänzen – der Name ist dann überall typsicher.
 */
const dot = { fill: "currentColor", stroke: "none" } as const;

const ICONS = {
  /* Marke */
  mark: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M6.9 10.3a5.4 5.4 0 0 1 3.3-3.4" />
    </>
  ),

  /* Navigation */
  start: (
    <>
      <circle cx="9.6" cy="13.6" r="6.1" />
      <circle cx="18.1" cy="6.4" r="2.9" />
      <circle cx="19.3" cy="17.3" r="1.7" />
    </>
  ),
  themen: (
    <>
      <circle cx="7.6" cy="7.6" r="3.6" />
      <circle cx="16.4" cy="7.6" r="3.6" />
      <circle cx="7.6" cy="16.4" r="3.6" />
      <circle cx="16.4" cy="16.4" r="3.6" />
    </>
  ),
  koepfe: (
    <>
      <circle cx="9" cy="8.6" r="3.3" />
      <path d="M3 19.4c.6-3.3 3-5.2 6-5.2s5.4 1.9 6 5.2" />
      <path d="M15.7 5.7a3 3 0 0 1 0 5.8" />
      <path d="M17.6 14.7c1.8.7 3 2.3 3.4 4.7" />
    </>
  ),
  bibliothek: <path d="M7.5 4.2h9a1.5 1.5 0 0 1 1.5 1.5v14.1l-6-3.9-6 3.9V5.7a1.5 1.5 0 0 1 1.5-1.5z" />,
  mitteilungen: (
    <>
      <path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.6 2.3H4.9l1.6-2.3z" />
      <path d="M10 20.6a2.2 2.2 0 0 0 4 0" />
    </>
  ),
  profil: (
    <>
      <circle cx="12" cy="8.6" r="3.6" />
      <path d="M5 19.8c.7-3.6 3.5-5.7 7-5.7s6.3 2.1 7 5.7" />
    </>
  ),
  suche: (
    <>
      <circle cx="11" cy="11" r="6.2" />
      <path d="M15.7 15.7 20 20" />
    </>
  ),
  entwuerfe: (
    <>
      <path d="M5 19l.9-3.9 9.7-9.7a1.8 1.8 0 0 1 2.6 0l.4.4a1.8 1.8 0 0 1 0 2.6l-9.7 9.7L5 19z" />
      <path d="M14 7l3 3" />
    </>
  ),
  einstellungen: (
    <>
      <path d="M4.5 7h8.5M18 7h1.5M4.5 12h2.5M12 12h7.5M4.5 17h6.5M16 17h3.5" />
      <circle cx="15.5" cy="7" r="2.3" />
      <circle cx="9.5" cy="12" r="2.3" />
      <circle cx="13.5" cy="17" r="2.3" />
    </>
  ),
  moderation: (
    <>
      <path d="M12 3.8l6.5 2.4v5.3c0 4-2.6 7-6.5 8.7-3.9-1.7-6.5-4.7-6.5-8.7V6.2L12 3.8z" />
      <path d="M9.2 12.1l2 2 3.7-3.9" />
    </>
  ),
  anmelden: (
    <>
      <path d="M14 4.5h3a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-3" />
      <path d="M10.5 8l4 4-4 4" />
      <path d="M14.5 12H5" />
    </>
  ),
  abmelden: (
    <>
      <path d="M10 4.5H7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3" />
      <path d="M15 8l4 4-4 4" />
      <path d="M19 12H9.5" />
    </>
  ),

  /* Bedienung */
  plus: <path d="M12 5.5v13M5.5 12h13" />,
  x: <path d="M6.8 6.8l10.4 10.4M17.2 6.8 6.8 17.2" />,
  zurueck: <path d="M14.5 5.5 8 12l6.5 6.5" />,
  weiter: <path d="M9.5 5.5 16 12l-6.5 6.5" />,
  unten: <path d="M5.5 9.5 12 16l6.5-6.5" />,
  pfeil: <path d="M5 12h14M13.2 6.2 19 12l-5.8 5.8" />,
  check: <path d="M5.5 12.6l4.1 4.1 8.9-9.3" />,
  mehr: (
    <>
      <circle cx="5.8" cy="12" r="1.4" {...dot} />
      <circle cx="12" cy="12" r="1.4" {...dot} />
      <circle cx="18.2" cy="12" r="1.4" {...dot} />
    </>
  ),
  extern: (
    <>
      <path d="M13.5 5.5h5v5" />
      <path d="M18.5 5.5 11 13" />
      <path d="M17.5 14.5v3a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 17.5V8a1.5 1.5 0 0 1 1.5-1.5h3" />
    </>
  ),
  link: (
    <>
      <path d="M10.3 13.7a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1" />
      <path d="M13.7 10.3a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1" />
    </>
  ),
  kopieren: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2.2" />
      <path d="M15.5 5.7A1.7 1.7 0 0 0 13.8 4.5H6.2a1.7 1.7 0 0 0-1.7 1.7v7.6a1.7 1.7 0 0 0 1.2 1.7" />
    </>
  ),
  bearbeiten: (
    <>
      <path d="M12 5.5H7A2 2 0 0 0 5 7.5v9.5a2 2 0 0 0 2 2h9.5a2 2 0 0 0 2-2v-5" />
      <path d="M10 14l.5-2.7 7.2-7.2a1.5 1.5 0 0 1 2.2 2.2l-7.2 7.2L10 14z" />
    </>
  ),
  loeschen: (
    <>
      <path d="M5 7h14" />
      <path d="M9.5 7V5.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7" />
      <path d="M6.8 7l.8 11.2a1.5 1.5 0 0 0 1.5 1.3h5.8a1.5 1.5 0 0 0 1.5-1.3L17.2 7" />
      <path d="M10.3 10.5V16M13.7 10.5V16" />
    </>
  ),
  melden: (
    <>
      <path d="M6 20.5V4.5" />
      <path d="M6 5h11.5l-2.3 3.8 2.3 3.8H6" />
    </>
  ),
  verborgen: (
    <>
      <path d="M4.5 4.5l15 15" />
      <path d="M10.2 6.2c.6-.1 1.2-.2 1.8-.2 4.3 0 7.3 3 8.7 6-.5 1.1-1.2 2.2-2.2 3.1" />
      <path d="M6.7 7.9C5.2 9 4 10.5 3.3 12c1.4 3 4.4 6 8.7 6 1.3 0 2.5-.3 3.5-.7" />
      <path d="M10 10.1a2.8 2.8 0 0 0 3.9 3.9" />
    </>
  ),
  sichtbar: (
    <>
      <path d="M3.3 12c1.4-3 4.4-6 8.7-6s7.3 3 8.7 6c-1.4 3-4.4 6-8.7 6s-7.3-3-8.7-6z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  sperren: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M6 6l12 12" />
    </>
  ),
  stern: <path d="M12 4.2l2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4-3.9-3.8 5.4-.8L12 4.2z" />,
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5" />
      <circle cx="12" cy="7.8" r="1" {...dot} />
    </>
  ),
  warnung: (
    <>
      <path d="M12 4.5 20.5 19h-17L12 4.5z" />
      <path d="M12 10.2v4.3" />
      <circle cx="12" cy="16.7" r="1" {...dot} />
    </>
  ),
  uhr: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  mail: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.4" />
      <path d="M4.5 7.5 12 13l7.5-5.5" />
    </>
  ),
  bild: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="2.4" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="M4.5 16.5l4.2-3.7 3.3 2.7 3-2.5 4.5 3.8" />
    </>
  ),
  hochladen: (
    <>
      <path d="M12 15.5V5" />
      <path d="M8 9l4-4 4 4" />
      <path d="M5 15.5v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2" />
    </>
  ),

  /* Aufnahme und Wiedergabe */
  play: <path d="M8.6 5.7v12.6a.9.9 0 0 0 1.4.8l9.9-6.3a.9.9 0 0 0 0-1.6l-9.9-6.3a.9.9 0 0 0-1.4.8z" {...dot} />,
  pause: (
    <>
      <rect x="6.8" y="6" width="3.8" height="12" rx="1.3" {...dot} />
      <rect x="13.4" y="6" width="3.8" height="12" rx="1.3" {...dot} />
    </>
  ),
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2.4" {...dot} />,
  anhoeren: <path d="M9 6.3v11.4l9-5.7-9-5.7z" />,
  neu: (
    <>
      <path d="M5.2 11a7 7 0 0 1 12.3-3.6L19 9.2" />
      <path d="M19 4.8v4.4h-4.4" />
      <path d="M18.8 13a7 7 0 0 1-12.3 3.6L5 14.8" />
      <path d="M5 19.2v-4.4h4.4" />
    </>
  ),
  text: (
    <>
      <path d="M5.5 7.2V5.5h13v1.7" />
      <path d="M12 5.5v13" />
      <path d="M9.6 18.5h4.8" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3.5" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v2.5" />
    </>
  ),
  video: (
    <>
      <rect x="3.5" y="6.5" width="12" height="11" rx="2.6" />
      <path d="M15.5 10.6 20.5 8v8l-5-2.6" />
    </>
  ),
  kamerawechsel: (
    <>
      <path d="M4 9a2 2 0 0 1 2-2h1.7l1.3-2h6l1.3 2H18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9z" />
      <path d="M9.3 12.2a2.9 2.9 0 0 1 5-1.1l.9 1" />
      <path d="M15.3 9.9v2.2h-2.2" />
      <path d="M14.7 14.3a2.9 2.9 0 0 1-5 1.1l-.9-1" />
      <path d="M8.7 16.6v-2.2h2.2" />
    </>
  ),
  essay: (
    <>
      <path d="M7.5 3.8h6.3l4.2 4.2v11.2a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1V4.8a1 1 0 0 1 1-1z" />
      <path d="M13.8 3.8V8H18" />
      <path d="M9.5 12.5h5M9.5 16h5" />
    </>
  ),

  /* Gespräch */
  antwort: (
    <>
      <path d="M10 7.2 5.2 12l4.8 4.8" />
      <path d="M5.2 12h8.3a5.5 5.5 0 0 1 5.5 5.5v.7" />
    </>
  ),
  teilen: (
    <>
      <path d="M12 14.8V4.5" />
      <path d="M8.2 8.3 12 4.5l3.8 3.8" />
      <path d="M6 12.5v5a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-5" />
    </>
  ),
  /* der KI-Agent: das einzige eckige Zeichen */
  agent: (
    <>
      <rect x="4.5" y="4.5" width="15" height="15" rx="1.5" />
      <path d="M9.5 10v4M14.5 10v4" />
    </>
  ),

  /* Darstellung */
  sonne: (
    <>
      <circle cx="12" cy="12" r="3.8" />
      <path d="M12 3.2v2M12 18.8v2M3.2 12h2M18.8 12h2M5.8 5.8l1.4 1.4M16.8 16.8l1.4 1.4M5.8 18.2l1.4-1.4M16.8 7.2l1.4-1.4" />
    </>
  ),
  mond: <path d="M19.6 14.3A7.9 7.9 0 0 1 9.7 4.4a7.9 7.9 0 1 0 9.9 9.9z" />,

  /* Essay-Editor */
  fett: (
    <>
      <path d="M7.5 5.5h5.3a3.2 3.2 0 0 1 0 6.4H7.5V5.5z" />
      <path d="M7.5 11.9h6.2a3.3 3.3 0 0 1 0 6.6H7.5v-6.6z" />
    </>
  ),
  kursiv: <path d="M10.5 5.5h6M7.5 18.5h6M14.5 5.5l-5 13" />,
  ueberschrift: <path d="M6.5 5.5v13M17.5 5.5v13M6.5 12h11" />,
  zitat: (
    <>
      <path d="M5.5 17c2.2 0 3.7-1.5 3.7-3.7V7.5H5v4.8h4.2" />
      <path d="M14.3 17c2.2 0 3.7-1.5 3.7-3.7V7.5h-4.2v4.8H18" />
    </>
  ),
  liste: (
    <>
      <path d="M9.5 7h10M9.5 12h10M9.5 17h10" />
      <circle cx="5.2" cy="7" r="1.1" {...dot} />
      <circle cx="5.2" cy="12" r="1.1" {...dot} />
      <circle cx="5.2" cy="17" r="1.1" {...dot} />
    </>
  ),
  nummern: (
    <>
      <path d="M10.5 7h9M10.5 12h9M10.5 17h9" />
      <path d="M4.7 5.7l1.4-.8v4.7" />
      <path d="M4.3 14.9c.4-1 2.7-1.1 2.7.3 0 1.2-2.7 2-2.7 3.8h2.9" />
    </>
  ),
  trenner: <path d="M4.5 12h15M9 6.5h6M9 17.5h6" />,
  code: <path d="M8.5 7.5 4 12l4.5 4.5M15.5 7.5 20 12l-4.5 4.5" />,
  fussnote: (
    <>
      <path d="M4.5 18.5h10M4.5 14h6.5" />
      <path d="M17.5 4.5v6.5M14.7 6.1l5.6 3.3M20.3 6.1l-5.6 3.3" />
    </>
  ),
  rueckgaengig: (
    <>
      <path d="M8.5 5.5l-4 4 4 4" />
      <path d="M4.5 9.5h9.3a4.7 4.7 0 0 1 0 9.4H9.5" />
    </>
  ),
  wiederholen: (
    <>
      <path d="M15.5 5.5l4 4-4 4" />
      <path d="M19.5 9.5h-9.3a4.7 4.7 0 0 0 0 9.4h4.3" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

/** Alle Namen, in der Reihenfolge der Liste oben (für die Stilprobe). */
export const iconNames = Object.keys(ICONS) as IconName[];

/**
 * Ein Icon. Es ist immer Schmuck (aria-hidden): die Bedeutung steht als Text daneben oder im
 * aria-label des Knopfes. Größe: 24 px, mit size="s" 18 px, mit size="xs" 15 px.
 */
export function Icon({ name, size, className }: { name: IconName; size?: "s" | "xs"; className?: string }) {
  return (
    <svg className={cx("ico", size && `ico--${size}`, className)} aria-hidden="true" focusable="false">
      <use href={`#i-${name}`} />
    </svg>
  );
}

/** Die Formen aller Icons, einmal pro Dokument (steht im Root-Layout direkt nach <body>). */
export function IconSprite() {
  return (
    <svg className="iconsprite" aria-hidden="true" focusable="false">
      {iconNames.map((name) => (
        <symbol key={name} id={`i-${name}`} viewBox="0 0 24 24">
          {ICONS[name]}
        </symbol>
      ))}
    </svg>
  );
}
