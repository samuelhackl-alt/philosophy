import "server-only";

import { env } from "@/lib/env";

/**
 * Wer die Plattform betreibt – aus der Umgebung (LEGAL_NAME, LEGAL_ADDRESS, LEGAL_EMAIL).
 * Nichts davon steht im Code: Impressum und Datenschutz zeigen genau das, was eingetragen ist,
 * und sagen offen, wenn etwas fehlt.
 */
export type Operator = {
  name: string | null;
  /** die Anschrift, zeilenweise */
  address: string[];
  email: string | null;
  /** Name, Anschrift und E-Mail sind alle eingetragen */
  complete: boolean;
  /** die Namen der Variablen, die noch fehlen */
  missing: string[];
};

/**
 * Teilt eine Anschrift in Zeilen. In einer Umgebungsvariablen steht sie in einer Zeile; als
 * Trenner gelten Komma, Semikolon, ein echter Zeilenumbruch und die Zeichenfolge „\n“.
 */
export function addressLines(value: string | undefined): string[] {
  return (value ?? "")
    .split(/\\n|[\n;,]/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function getOperator(): Operator {
  const address = addressLines(env.LEGAL_ADDRESS);
  const missing = [
    ...(env.LEGAL_NAME ? [] : ["LEGAL_NAME"]),
    ...(address.length > 0 ? [] : ["LEGAL_ADDRESS"]),
    ...(env.LEGAL_EMAIL ? [] : ["LEGAL_EMAIL"]),
  ];
  return { name: env.LEGAL_NAME ?? null, address, email: env.LEGAL_EMAIL ?? null, complete: missing.length === 0, missing };
}
