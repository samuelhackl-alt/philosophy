/** Fügt Klassennamen zusammen und lässt alles Leere weg: cx("btn", primary && "btn--primary"). */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** style={{ … }} mit eigenen CSS-Variablen (z. B. { "--h": 215 }) – ohne Typfehler. */
export function vars(values: Record<`--${string}`, string | number>): React.CSSProperties {
  return values as React.CSSProperties;
}
